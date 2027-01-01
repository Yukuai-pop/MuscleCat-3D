/**
 * Multi-frame zstd decompression utility for DeepSeek Harness (.jsonl.zstd) and Codex (.jsonl.zst).
 * IMPORTANT: Node 24's zlib.zstdDecompressSync stops after the FIRST frame in a concatenated
 * multi-frame stream (such as DSH append batches!). Therefore we explicitly split and decode
 * every concatenated zstd frame, tolerate false magic bytes inside payloads, and gracefully
 * recover all valid preceding frames if the final frame is truncated mid-write.
 */

import zlib from 'node:zlib';

// Zstd frame magic number: 0xFD2FB528 little-endian => 28 B5 2F FD
const ZSTD_MAGIC_0 = 0x28;
const ZSTD_MAGIC_1 = 0xb5;
const ZSTD_MAGIC_2 = 0x2f;
const ZSTD_MAGIC_3 = 0xfd;

function findZstdFrameOffsets(buf) {
  const offsets = [];
  for (let i = 0; i <= buf.length - 4; i++) {
    if (
      buf[i] === ZSTD_MAGIC_0 &&
      buf[i + 1] === ZSTD_MAGIC_1 &&
      buf[i + 2] === ZSTD_MAGIC_2 &&
      buf[i + 3] === ZSTD_MAGIC_3
    ) {
      offsets.push(i);
    }
  }
  return offsets;
}

function decompressSingleSlice(slice) {
  return Buffer.from(zlib.zstdDecompressSync(slice, {maxOutputLength: 64*1024*1024}));

}

/**
 * Safely decompress single-frame or concatenated multi-frame zstd buffer.
 * Returns { text, truncated, frameCount }. Never throws on mid-write truncated tail frames.
 */
export function decompressZstdMultiFrame(buf) {
  if (!buf || buf.length === 0) {
    return { text: '', truncated: false, frameCount: 0 };
  }
  const buffer = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  const offsets = findZstdFrameOffsets(buffer);

  if (offsets.length === 0) {
    return { text: '', truncated: true, frameCount: 0 };
  }

  // Fast path: single frame cleanly
  if (offsets.length === 1 && offsets[0] === 0) {
    try {
      const dec = decompressSingleSlice(buffer);
      return { text: dec.toString('utf8'), truncated: false, frameCount: 1 };
    } catch {
      return { text: '', truncated: true, frameCount: 0 };
    }
  }

  // Multi-frame concatenated stream (DSH session.v4.jsonl.zstd / appended frames):
  // Decode every frame boundary; if a magic occurrence happened inside compressed data,
  // extend to the subsequent magic offset until a valid complete frame decodes.
  const chunks = [];
  let truncated = false;
  let frameCount = 0;
  let i = 0;

  while (i < offsets.length) {
    const start = offsets[i];
    let decoded = null;
    let nextIdx = i + 1;

    for (let j = i + 1; j <= offsets.length; j++) {
      const end = j < offsets.length ? offsets[j] : buffer.length;
      const slice = buffer.subarray(start, end);
      try {
        // Validate exact single-frame completeness: try fzstd on exact slice if available, else zlib
        decoded = decompressSingleSlice(slice);
        nextIdx = j;
        break;
      } catch {
        // Continue trying longer span in case magic bytes appeared inside payload
      }
    }

    if (decoded !== null) {
      chunks.push(decoded);
      frameCount++;
      i = nextIdx;
    } else {
      truncated = true;
      break;
    }
  }

  return {
    text: chunks.length ? Buffer.concat(chunks).toString('utf8') : '',
    truncated,
    frameCount,
  };
}
