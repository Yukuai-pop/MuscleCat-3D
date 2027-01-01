/**
 * OpenAI Codex local session adapter (P0).
 * Reads ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl[.zst] ONLY when enabled.
 * Strictly emits redacted normalized events conforming to contracts/agent_event.schema.json.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sanitizeProjectLabel, sanitizeSessionId } from '../../shared/state.mjs';
import { IncrementalLogTailer } from './log-tailer.mjs';
import { classifySafeTaskHint } from './task-summary.mjs';

const QUOTA_RE = /(insufficient[_\s-]?quota|usage[_\s-]?limit[_\s-]?reached|quota[_\s-]?(exceeded|exhausted|empty)|billing[_\s-]?hard[_\s-]?limit)/i;

export function defaultCodexDir() {
  return path.join(os.homedir(), '.codex', 'sessions');
}

export function discoverCodexSessionFiles(rootDir, maxFiles = 24) {
  const results = [];
  if (!rootDir || !fs.existsSync(rootDir)) return results;

  function walk(dir, depth) {
    if (depth > 4) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile() && /^rollout-.*\.jsonl(\.zst|\.zstd)?$/i.test(ent.name)) {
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

function sessionIdFromFilename(filePath) {
  const base = path.basename(filePath).replace(/\.jsonl(\.zst|\.zstd)?$/i, '');
  // Extract UUID suffix if present
  const m = base.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
  return sanitizeSessionId(m ? m[1] : base) || 'codex_session';
}

function parseTimestamp(obj, fallbackMs) {
  const raw = obj.timestampMs ?? obj.timestamp ?? obj.ts ?? obj.payload?.timestamp;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed) && parsed >= 0) return parsed;
  }
  return fallbackMs;
}

export function parseCodexLine(line, { filePath = '', lineIndex = 0, nowMs = Date.now(), sessionMetaCache = null, taskHints = null } = {}) {
  const fallbackSid = sessionIdFromFilename(filePath || 'rollout-codex.jsonl');
  let obj;
  try {
    obj = JSON.parse(line);
  } catch {
    return {
      source: 'codex',
      sessionId: fallbackSid,
      status: 'unknown',
      timestampMs: Math.round(nowMs),
      eventId: `codex-parseerr-${fallbackSid}-${lineIndex}`,
      evidence: 'parse-error',
      mode: 'live',
    };
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

  const topType = String(obj.type ?? '').toLowerCase();
  const payload = obj.payload && typeof obj.payload === 'object' ? obj.payload : obj;
  const subType = String(payload.type ?? obj.event ?? '').toLowerCase();
  const timestampMs = parseTimestamp(obj, nowMs);

  // Cache safe project basename from session_meta without ever forwarding full cwd!
  if (['session_meta','turn_context'].includes(topType) && payload.cwd && sessionMetaCache) {
    const label = sanitizeProjectLabel(String(payload.cwd));
    if (label) sessionMetaCache.set(filePath, label);
    return null;
  }

  const sid = sanitizeSessionId(String(payload.session_id ?? obj.session_id ?? fallbackSid)) || fallbackSid;
  const projectLabel =
    sanitizeProjectLabel(payload.projectLabel ?? payload.cwd) ??
    (sessionMetaCache ? sessionMetaCache.get(filePath) : undefined);

  const eventId = `codex-${sanitizeSessionId(String(obj.id ?? payload.call_id ?? `${lineIndex}-${timestampMs}`)) || lineIndex}`.slice(0, 128);
  const errCode = String(payload.error?.code ?? payload.code ?? payload.error_type ?? obj.error?.code ?? '');

  let status = null;
  let evidence = null;

  if (QUOTA_RE.test(errCode) || subType === 'usage_limit_reached' || subType === 'quota_exceeded') {
    status = 'quota_empty';
    evidence = 'explicit-limit';
  } else if (
    subType === 'approval_request' ||
    subType === 'exec_approval_request' ||
    subType === 'apply_patch_approval_request' ||
    subType === 'request_user_input' ||
    subType === 'elicitation_request'
  ) {
    status = 'waiting';
    evidence = 'explicit-event';
  } else if (subType === 'turn_aborted' || subType === 'task_cancelled' || subType === 'cancelled') {
    status = 'cancelled';
    evidence = 'cancelled-event';
  } else if (subType === 'error' || subType === 'turn_failed' || subType === 'task_failed' || topType === 'error') {
    status = 'failed';
    evidence = 'explicit-event';
  } else if (subType === 'task_complete' || subType === 'turn_complete' || subType === 'agent_turn_complete') {
    status = 'success';
    evidence = 'explicit-event';
  } else if (
    subType === 'function_call' ||
    subType === 'custom_tool_call' ||
    subType === 'exec_command_begin' ||
    subType === 'exec_command_end' ||
    subType === 'patch_apply_begin' ||
    subType === 'mcp_tool_call_begin' ||
    subType === 'tool_call'
  ) {
    status = 'running';
    evidence = 'tool-event';
  } else if (
    subType === 'task_started' ||
    subType === 'turn_started' ||
    subType === 'user_message' ||
    subType === 'agent_reasoning' ||
    subType === 'reasoning'
  ) {
    status = 'thinking';
    evidence = subType === 'task_started' || subType === 'turn_started' ? 'session-start' : 'explicit-event';
  } else if (subType === 'session_idle') {
    status = 'idle';
    evidence = 'session-inactive';
  } else {
    return null;
  }

  if (taskHints) {
    const toolName = String(payload.name ?? payload.tool_name ?? payload.tool ?? obj.name ?? '');
    taskHints.set(sid, classifySafeTaskHint({ status, rawType: subType || topType, toolName }));
  }

  return {
    source: 'codex',
    sessionId: sid,
    status,
    timestampMs,
    eventId,
    evidence,
    mode: 'live',
    ...(projectLabel ? { projectLabel } : {}),
  };
}

export class CodexAdapter {
  constructor({ rootDir = defaultCodexDir() } = {}) {
    this.source = 'codex';
    this.rootDir = rootDir;
    this.tailer = new IncrementalLogTailer();
    this.sessionMetaCache = new Map();
    this.taskHints = new Map();
    this.running = false;
  }

  start() {
    this.running = true;
    const files = discoverCodexSessionFiles(this.rootDir);
    this.tailer.watermarkFiles(files);
  }

  stop() {
    this.running = false;
    this.tailer.reset();
    this.sessionMetaCache.clear();
    this.taskHints.clear();
  }

  getTaskHint(sessionId) {
    return this.taskHints.get(sessionId) ?? null;
  }

  poll(nowMs = Date.now()) {
    if (!this.running) return [];
    const files = discoverCodexSessionFiles(this.rootDir);
    const lines = this.tailer.pollFiles(files);
    const events = [];
    for (const item of lines) {
      const ev = parseCodexLine(item.line, {
        filePath: item.filePath,
        lineIndex: item.lineIndex,
        nowMs,
        sessionMetaCache: this.sessionMetaCache,
        taskHints: this.taskHints,
      });
      if (ev) events.push(ev);
    }
    return events;
  }
}
