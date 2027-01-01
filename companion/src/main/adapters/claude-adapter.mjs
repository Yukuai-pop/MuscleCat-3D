/**
 * Claude Code local session adapter (P1).
 * Reads ~/.claude/projects/<project-slug>/<uuid>.jsonl ONLY when enabled.
 * Strictly excludes subagents/ and agent-*.jsonl; NEVER uses timeout heuristics for waiting!
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sanitizeProjectLabel, sanitizeSessionId } from '../../shared/state.mjs';
import { IncrementalLogTailer } from './log-tailer.mjs';
import { classifySafeTaskHint } from './task-summary.mjs';

const UUID_JSONL_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/i;
const QUOTA_RE = /(credit[_\s-]?balance|quota[_\s-]?(exceeded|exhausted)|usage[_\s-]?limit[_\s-]?reached|spending[_\s-]?limit)/i;

export function defaultClaudeDir() {
  return path.join(os.homedir(), '.claude', 'projects');
}

export function discoverClaudeSessionFiles(rootDir, maxFiles = 24) {
  const results = [];
  if (!rootDir || !fs.existsSync(rootDir)) return results;

  function walk(dir, depth) {
    if (depth > 2) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (/^(subagents|tool-results)$/i.test(ent.name)) continue;
        walk(full, depth + 1);
      } else if (ent.isFile() && UUID_JSONL_RE.test(ent.name)) {
        try {
          const st = fs.statSync(full);
          results.push({ full, mtimeMs: st.mtimeMs });
        } catch {
          // ignore
        }
      }
    }
  }

  walk(rootDir, 0);
  results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return results.slice(0, maxFiles).map((x) => x.full);
}

export function parseClaudeLine(line, { filePath = '', lineIndex = 0, nowMs = Date.now(), taskHints = null } = {}) {
  const sid = sanitizeSessionId(path.basename(filePath || 'claude.jsonl', '.jsonl')) || 'claude_session';
  const rawSlug = path.basename(path.dirname(filePath || 'project'));
  const slugTail = rawSlug.split('-').filter(Boolean).pop();
  const projectLabel = sanitizeProjectLabel(slugTail);

  let obj;
  try {
    obj = JSON.parse(line);
  } catch {
    return {
      source: 'claude-code',
      sessionId: sid,
      status: 'unknown',
      timestampMs: Math.round(nowMs),
      eventId: `claude-parseerr-${sid}-${lineIndex}`,
      evidence: 'parse-error',
      mode: 'live',
      ...(projectLabel ? { projectLabel } : {}),
    };
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

  const rawType = String(obj.type ?? '').toLowerCase();
  const rawTs = obj.timestamp ? Date.parse(String(obj.timestamp)) : NaN;
  const timestampMs = !Number.isNaN(rawTs) && rawTs >= 0 ? rawTs : Math.round(nowMs);
  const eventId = `claude-${sanitizeSessionId(String(obj.uuid ?? `${lineIndex}-${timestampMs}`)) || lineIndex}`.slice(0, 128);
  const errCode = String(obj.error?.type ?? obj.error?.code ?? obj.subtype ?? '');

  let status = null;
  let evidence = null;

  if (QUOTA_RE.test(errCode)) {
    status = 'quota_empty';
    evidence = 'explicit-limit';
  } else if (rawType === 'permission_request' || obj.subtype === 'permission_request') {
    status = 'waiting';
    evidence = 'explicit-event';
  } else if (obj.subtype === 'turn_aborted' || obj.subtype === 'cancelled') {
    status = 'cancelled';
    evidence = 'cancelled-event';
  } else if (rawType === 'error' || obj.isApiErrorMessage === true) {
    status = 'failed';
    evidence = 'explicit-event';
  } else if (rawType === 'system' && obj.subtype === 'turn_duration') {
    status = 'success';
    evidence = 'explicit-event';
  } else if (rawType === 'assistant') {
    const content = Array.isArray(obj.message?.content) ? obj.message.content : [];
    const hasToolUse = content.some((c) => c && c.type === 'tool_use');
    const stopReason = obj.message?.stop_reason;
    if (hasToolUse) {
      status = 'running';
      evidence = 'tool-event';
    } else if (stopReason === 'end_turn') {
      status = 'success';
      evidence = 'explicit-event';
    } else {
      status = 'thinking';
      evidence = 'explicit-event';
    }
  } else if (rawType === 'user') {
    const content = Array.isArray(obj.message?.content) ? obj.message.content : [];
    const hasToolResult = content.some((c) => c && c.type === 'tool_result');
    status = hasToolResult ? 'running' : 'thinking';
    evidence = hasToolResult ? 'tool-event' : 'session-start';
  } else {
    return null;
  }

  if (taskHints) {
    const content = Array.isArray(obj.message?.content) ? obj.message.content : [];
    const toolBlock = content.find((c) => c && c.type === 'tool_use');
    const toolName = String(toolBlock?.name ?? '');
    taskHints.set(sid, classifySafeTaskHint({ status, rawType: obj.subtype || rawType, toolName }));
  }

  return {
    source: 'claude-code',
    sessionId: sid,
    status,
    timestampMs,
    eventId,
    evidence,
    mode: 'live',
    ...(projectLabel ? { projectLabel } : {}),
  };
}

export class ClaudeAdapter {
  constructor({ rootDir = defaultClaudeDir() } = {}) {
    this.source = 'claude-code';
    this.rootDir = rootDir;
    this.tailer = new IncrementalLogTailer();
    this.taskHints = new Map();
    this.running = false;
  }

  start() {
    this.running = true;
    const files = discoverClaudeSessionFiles(this.rootDir);
    this.tailer.watermarkFiles(files);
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
    const files = discoverClaudeSessionFiles(this.rootDir);
    const lines = this.tailer.pollFiles(files);
    const events = [];
    for (const item of lines) {
      const ev = parseClaudeLine(item.line, {
        filePath: item.filePath,
        lineIndex: item.lineIndex,
        nowMs,
        taskHints: this.taskHints,
      });
      if (ev) events.push(ev);
    }
    return events;
  }
}
