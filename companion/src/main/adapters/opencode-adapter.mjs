/**
 * OpenCode local log adapter (P1).
 * Reads ~/.local/share/opencode/log/opencode.log (or user override) key=value structured log lines ONLY when enabled.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sanitizeProjectLabel, sanitizeSessionId } from '../../shared/state.mjs';
import { IncrementalLogTailer } from './log-tailer.mjs';
import { classifySafeTaskHint } from './task-summary.mjs';

const QUOTA_RE = /(quota[_\s-]?(exceeded|exhausted)|insufficient[_\s-]?balance|credit[_\s-]?limit)/i;

export function defaultOpencodeDir() {
  const xdg = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(xdg, 'opencode', 'log');
}

export function discoverOpencodeLogFiles(rootDir) {
  if (!rootDir || !fs.existsSync(rootDir)) return [];
  try {
    const st = fs.statSync(rootDir);
    if (st.isFile()) return [rootDir];
    return fs
      .readdirSync(rootDir)
      .filter((f) => /\.log$/i.test(f))
      .map((f) => path.join(rootDir, f));
  } catch {
    return [];
  }
}

export function parseOpencodeLine(line, { lineIndex = 0, nowMs = Date.now(), taskHints = null } = {}) {
  if (typeof line !== 'string' || !line.trim()) return null;
  // Structured key=value extraction (ignoring free-form message bodies so zero prompts/secrets leak)
  const kv = {};
  const re = /([A-Za-z_][A-Za-z0-9_.-]*)=("([^"]*)"|([^\s]+))/g;
  let m;
  while ((m = re.exec(line)) !== null) {
    kv[m[1].toLowerCase()] = m[3] ?? m[4] ?? '';
  }

  const tsRaw = kv.timestamp || kv.time || kv.ts || line.slice(0, 24);
  const parsedTs = Date.parse(tsRaw);
  const timestampMs = !Number.isNaN(parsedTs) && parsedTs >= 0 ? parsedTs : Math.round(nowMs);
  const sid = sanitizeSessionId(kv.sessionid || kv.session || kv.run || kv.id || 'opencode_main') || 'opencode_main';
  const projectLabel = sanitizeProjectLabel(kv.project || kv.workspace || kv.directory);
  const evType = (kv.event || kv.action || kv.state || '').toLowerCase();
  const msg = (kv.message || '').toLowerCase();
  const level = (kv.level || '').toLowerCase();
  const errCode = kv.code || kv.error || '';
  const eventId = `opencode-${sid}-${lineIndex}-${timestampMs}`.slice(0, 128);

  let status = null;
  let evidence = null;

  if (QUOTA_RE.test(errCode) || evType === 'quota_exceeded') {
    status = 'quota_empty';
    evidence = 'explicit-limit';
  } else if (evType === 'permission.asked' || evType === 'approval.requested' || evType === 'waiting') {
    status = 'waiting';
    evidence = 'explicit-event';
  } else if (evType === 'session.cancelled' || evType === 'aborted') {
    status = 'cancelled';
    evidence = 'cancelled-event';
  } else if (evType === 'session.error' || evType === 'turn.failed' || (level === 'error' && kv.service === 'session')) {
    status = 'failed';
    evidence = 'explicit-event';
  } else if (evType === 'session.completed' || evType === 'turn.complete' || evType === 'session.idle') {
    status = evType === 'session.idle' ? 'idle' : 'success';
    evidence = evType === 'session.idle' ? 'session-inactive' : 'explicit-event';
  } else if (kv.tool || evType === 'tool.execute' || evType === 'tool.call') {
    status = 'running';
    evidence = 'tool-event';
  } else if (
    evType === 'session.start' ||
    evType === 'turn.start' ||
    evType === 'thinking' ||
    msg === 'creating instance' ||
    msg === 'bootstrapping'
  ) {
    status = 'thinking';
    evidence = evType.includes('start') || msg === 'creating instance' || msg === 'bootstrapping' ? 'session-start' : 'explicit-event';
  } else {
    return null;
  }

  if (taskHints) {
    taskHints.set(sid, classifySafeTaskHint({ status, rawType: evType || msg, toolName: kv.tool || '' }));
  }

  return {
    source: 'opencode',
    sessionId: sid,
    status,
    timestampMs,
    eventId,
    evidence,
    mode: 'live',
    ...(projectLabel ? { projectLabel } : {}),
  };
}

export class OpencodeAdapter {
  constructor({ rootDir = defaultOpencodeDir() } = {}) {
    this.source = 'opencode';
    this.rootDir = rootDir;
    this.tailer = new IncrementalLogTailer();
    this.taskHints = new Map();
    this.running = false;
  }

  start() {
    this.running = true;
    this.tailer.watermarkFiles(discoverOpencodeLogFiles(this.rootDir));
  }

  stop() {
    this.running = false;
    this.tailer.reset();
    this.taskHints.clear();
  }

  getTaskHint(sessionId) {
    return this.taskHints.get(sessionId) ?? null;
  }

  poll(nowMs = Date.now()) {
    if (!this.running) return [];
    const lines = this.tailer.pollFiles(discoverOpencodeLogFiles(this.rootDir));
    const events = [];
    for (const item of lines) {
      const ev = parseOpencodeLine(item.line, {
        lineIndex: item.lineIndex,
        nowMs,
        taskHints: this.taskHints,
      });
      if (ev) events.push(ev);
    }
    return events;
  }
}
