/**
 * Incremental, rotation-safe, partial-line-safe local log tailer (supports plain text & zstd files).
 * Enforces startup watermark (never replays historical sessions on startup) and immediate stop on disable.
 */

import fs from 'node:fs';
import { decompressZstdMultiFrame } from './zstd-util.mjs';

const MAX_LINE_BYTES = 256 * 1024;
const MAX_ZSTD_READ_BYTES = 16 * 1024 * 1024;

export class IncrementalLogTailer {
  constructor({ maxTrackedFiles = 64 } = {}) {
    this.maxTrackedFiles = maxTrackedFiles;
    /** @type {Map<string, { size: number, mtimeMs: number, offset: number, remainder: string, lineCount: number, isZstd: boolean }>} */
    this.files = new Map();
    this.initialized = false;
  }

  reset() {
    this.files.clear();
    this.initialized = false;
  }

  /**
   * Record startup watermark for existing files so history does NOT fire stale alerts.
   * For plain JSONL files we seek straight to EOF; for zstd files we record existing line count.
   */
  watermarkFiles(filePaths, prefixBytes = null) {
    for (const fp of filePaths.slice(0, this.maxTrackedFiles)) {
      try {
        const st = fs.statSync(fp);
        const isZstd = /\.zst(d)?$/i.test(fp);
        let lineCount = 0;
        if (isZstd && st.size > 0 && st.size <= MAX_ZSTD_READ_BYTES) {
          const buf = fs.readFileSync(fp).subarray(0,prefixBytes ?? st.size);
          const { text } = decompressZstdMultiFrame(buf);
          lineCount = text ? text.split(/\r?\n/).filter(Boolean).length : 0;
        }
        this.files.set(fp, {
          size: prefixBytes ?? st.size,
          mtimeMs: st.mtimeMs,
          offset: isZstd ? 0 : st.size,
          remainder: '',
          lineCount,
          isZstd,
        });
      } catch {
        // Ignore vanished or unreadable files gracefully
      }
    }
    this.initialized = true;
  }

  /**
   * Poll file list and return newly appended complete lines: [{ filePath, line, lineIndex, truncatedZstd }]
   */
  pollFiles(filePaths) {
    const out = [];
    const activeSet = new Set(filePaths.slice(0, this.maxTrackedFiles));

    // Prune vanished files to keep memory bounded
    for (const existing of this.files.keys()) {
      if (!activeSet.has(existing)) {
        this.files.delete(existing);
      }
    }

    for (const fp of activeSet) {
      let st;
      try {
        st = fs.statSync(fp);
      } catch {
        continue;
      }
      if (!st.isFile()) continue;

      const isZstd = /\.zst(d)?$/i.test(fp);
      let entry = this.files.get(fp);

      if (!entry) {
        // Brand-new session file created AFTER startup watermark -> read from byte 0!
        entry = {
          size: 0,
          mtimeMs: 0,
          offset: 0,
          remainder: '',
          lineCount: 0,
          isZstd,
        };
        this.files.set(fp, entry);
      }

      if (st.size === entry.size && st.mtimeMs === entry.mtimeMs && (entry.isZstd || entry.offset >= st.size)) {
        continue;
      }

      if (isZstd) {
        if (st.size === 0 || st.size > MAX_ZSTD_READ_BYTES) {
          entry.size = st.size;
          entry.mtimeMs = st.mtimeMs;
          continue;
        }
        try {
          const buf = fs.readFileSync(fp);
          const { text, truncated } = decompressZstdMultiFrame(buf);
          const allLines = text ? text.split(/\r?\n/).filter((l) => l.length > 0) : [];
          // Handle file rotation / replacement (fewer lines than before)
          const startIdx = allLines.length < entry.lineCount ? 0 : entry.lineCount;
          for (let i = startIdx; i < allLines.length; i++) {
            const line = allLines[i].length > MAX_LINE_BYTES ? allLines[i].slice(0, MAX_LINE_BYTES) : allLines[i];
            out.push({ filePath: fp, line, lineIndex: i, truncatedZstd: truncated });
          }
          entry.lineCount = allLines.length;
          entry.size = st.size;
          entry.mtimeMs = st.mtimeMs;
        } catch {
          // Unreadable / permission denied / mid-write lock -> retry next tick cleanly
        }
        continue;
      }

      // Plain-text JSONL / log incremental byte-offset read
      if (st.size < entry.offset) {
        // File was rotated or truncated -> reset cleanly to start!
        entry.offset = 0;
        entry.remainder = '';
        entry.lineCount = 0;
      }

      const toRead = Math.min(st.size - entry.offset, 2 * 1024 * 1024);
      if (toRead <= 0) {
        entry.size = st.size;
        entry.mtimeMs = st.mtimeMs;
        continue;
      }

      let fd = null;
      try {
        fd = fs.openSync(fp, 'r');
        const chunkBuf = Buffer.allocUnsafe(toRead);
        const bytesRead = fs.readSync(fd, chunkBuf, 0, toRead, entry.offset);
        entry.offset += bytesRead;
        entry.size = st.size;
        entry.mtimeMs = st.mtimeMs;

        const text = entry.remainder + chunkBuf.subarray(0, bytesRead).toString('utf8');
        const parts = text.split(/\r?\n/);
        // Last element is incomplete unless chunk ended with newline
        entry.remainder = parts.pop() ?? '';
        if (entry.remainder.length > MAX_LINE_BYTES) {
          entry.remainder = entry.remainder.slice(-MAX_LINE_BYTES);
        }

        for (const rawLine of parts) {
          if (!rawLine.trim()) continue;
          const line = rawLine.length > MAX_LINE_BYTES ? rawLine.slice(0, MAX_LINE_BYTES) : rawLine;
          out.push({ filePath: fp, line, lineIndex: entry.lineCount++, truncatedZstd: false });
        }
      } catch {
        // Ignore transient lock/permission error
      } finally {
        if (fd !== null) {
          try {
            fs.closeSync(fd);
          } catch {
            // ignore
          }
        }
      }
    }

    return out;
  }
}
