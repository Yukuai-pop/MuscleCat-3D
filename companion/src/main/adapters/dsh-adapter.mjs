/**
 * DeepSeek Harness (DSH) local session adapter (P0).
 * Reads ~/.dsh/sessions/<workspace-slug>/<session-id>/session*.jsonl[.zstd] ONLY when enabled.
 * Strictly emits normalized redacted events conforming to contracts/agent_event.schema.json.
 * Never exports raw prompts, responses, tokens, credentials, or absolute paths.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sanitizeProjectLabel, sanitizeSessionId } from '../../shared/state.mjs';
import { IncrementalLogTailer } from './log-tailer.mjs';
import { classifySafeTaskHint } from './task-summary.mjs';

const QUOTA_RE = /(insufficient[_\s-]?balance|quota[_\s-]?(exceeded|exhausted|empty)|out[_\s-]?of[_\s-]?credits?|billing[_\s-]?limit|balance[_\s-]?zero)/i;

export function defaultDshDir() {
  return path.join(os.homedir(), '.dsh', 'sessions');
}

export function discoverDshSessionFiles(rootDir, maxFiles = 24) {
  const results = [];
  if (!rootDir || !fs.existsSync(rootDir)) return results;

  function walk(dir, depth) {
    if (depth > 3) return;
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
      } else if (ent.isFile() && /^session(\.v\d+)?\.jsonl(\.zstd|\.zst)?$/i.test(ent.name)) {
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

function extractSessionMetaFromPath(filePath) {
  const sessionDir = path.dirname(filePath);
  const workspaceDir = path.dirname(sessionDir);
  const rawSid = path.basename(sessionDir);
  const rawWsSlug = path.basename(workspaceDir);
  // Slug e.g. "--D-GitHub-MuscleCat--" -> take safe final component after '-' or '_' if slugified
  let labelCandidate = rawWsSlug.replace(/^--+|--+$/g, '');
  if (labelCandidate.includes('-')) {
    const parts = labelCandidate.split('-').filter(Boolean);
    labelCandidate = parts[parts.length - 1] || labelCandidate;
  }
  return {
    sessionId: sanitizeSessionId(rawSid) || 'dsh_session',
    projectLabel: sanitizeProjectLabel(labelCandidate),
  };
}

function parseTimestamp(obj, fallbackMs) {
  const raw = obj.timestampMs ?? obj.timestamp ?? obj.ts ?? obj.createdAt ?? obj.time;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed) && parsed >= 0) return parsed;
  }
  return fallbackMs;
}

/**
 * Parse a single DeepSeek Harness JSONL record into a normalized redacted event (or null if ignored).
 */
export function parseDshLine(line, { filePath = '', lineIndex = 0, nowMs = Date.now(), taskHints = null } = {}) {
  let obj;
  try {
    obj = JSON.parse(line);
  } catch {
    const meta = extractSessionMetaFromPath(filePath || 'dsh/session');
    return {
      source: 'deepseek-harness',
      sessionId: meta.sessionId,
      status: 'unknown',
      timestampMs: Math.round(nowMs),
      eventId: `dsh-parseerr-${meta.sessionId}-${lineIndex}`,
      evidence: 'parse-error',
      mode: 'live',
      ...(meta.projectLabel ? { projectLabel: meta.projectLabel } : {}),
    };
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

  const meta = extractSessionMetaFromPath(filePath || 'dsh/session');
  const sid = sanitizeSessionId(String(obj.sessionId ?? obj.session_id ?? meta.sessionId)) || meta.sessionId;
  const projectLabel = sanitizeProjectLabel(obj.projectName ?? obj.projectLabel) ?? meta.projectLabel;
  const timestampMs = parseTimestamp(obj, nowMs);
  const rawType = String(obj.type ?? obj.event ?? obj.kind ?? '').toLowerCase();
  const rawId = obj.id ?? obj.eventId ?? obj.seq ?? `${lineIndex}-${timestampMs}`;
  const eventId = `dsh-${sanitizeSessionId(String(rawId)) || lineIndex}`.slice(0, 128);

  const errCode = String(obj.error?.code ?? obj.errorCode ?? obj.code ?? obj.reason ?? '');
  const errType = String(obj.error?.type ?? obj.errorType ?? '');

  let status = null;
  let evidence = null;

  // 1. Explicit quota / balance exhaustion ONLY (never plain 429/timeout!)
  if (QUOTA_RE.test(errCode) || QUOTA_RE.test(errType) || rawType === 'quota/empty' || rawType === 'billing/exhausted') {
    status = 'quota_empty';
    evidence = 'explicit-limit';
  }
  // 2. Explicit approval / user input waiting ONLY
  else if (
    rawType === 'approval/request' ||
    rawType === 'permission/request' ||
    rawType === 'tool/approval_request' ||
    rawType === 'waiting_for_approval' ||
    rawType === 'elicitation/request' ||
    rawType === 'input/request'
  ) {
    status = 'waiting';
    evidence = 'explicit-event';
  }
  // 3. Explicit cancellation
  else if (rawType === 'turn/cancelled' || rawType === 'turn/aborted' || rawType === 'session/cancelled' || rawType === 'cancelled') {
    status = 'cancelled';
    evidence = 'cancelled-event';
  }
  // 4. Explicit error / failure
  else if (rawType === 'error' || rawType === 'turn/error' || rawType === 'turn/failed' || rawType === 'tool/error' || obj.status === 'failed') {
    status = 'failed';
    evidence = 'explicit-event';
  }
  // 5. Explicit completion
  else if (rawType === 'turn/end' || rawType === 'turn/complete' || rawType === 'session/complete') {
    if (obj.status === 'cancelled' || obj.reason === 'cancelled' || obj.reason === 'aborted') {
      status = 'cancelled';
      evidence = 'cancelled-event';
    } else if (obj.status === 'failed' || obj.error) {
      status = QUOTA_RE.test(errCode) ? 'quota_empty' : 'failed';
      evidence = status === 'quota_empty' ? 'explicit-limit' : 'explicit-event';
    } else {
      status = 'success';
      evidence = 'explicit-event';
    }
  }
  // 6. Tool execution
  else if (
    rawType === 'tool/call' ||
    rawType === 'tool-call-chunks' ||
    rawType === 'tool/result' ||
    rawType === 'tool/start' ||
    rawType === 'command/start'
  ) {
    status = 'running';
    evidence = 'tool-event';
  }
  // 7. Turn/step start or model reasoning/assistant streaming
  else if (
    rawType === 'turn/start' ||
    rawType === 'step/start' ||
    rawType === 'user/message' ||
    rawType === 'reasoning-chunks' ||
    rawType === 'text-chunks' ||
    rawType === 'assistant/chunk'
  ) {
    status = 'thinking';
    evidence = rawType === 'turn/start' || rawType === 'user/message' ? 'session-start' : 'explicit-event';
  }
  // 8. Explicit idle/inactive
  else if (rawType === 'session/idle' || rawType === 'session/inactive') {
    status = 'idle';
    evidence = 'session-inactive';
  } else {
    return null;
  }

  if (taskHints) {
    const toolName = String(obj.tool_name ?? obj.toolName ?? obj.name ?? obj.tool?.name ?? '');
    taskHints.set(sid, classifySafeTaskHint({ status, rawType, toolName }));
  }

  return {
    source: 'deepseek-harness',
    sessionId: sid,
    status,
    timestampMs,
    eventId,
    evidence,
    mode: 'live',
    ...(projectLabel ? { projectLabel } : {}),
  };
}

export class DshAdapter {
  constructor({ rootDir = defaultDshDir() } = {}) {
    this.source = 'deepseek-harness';
    this.rootDir = rootDir;
    this.tailer = new IncrementalLogTailer();
    this.taskHints = new Map();
    this.running = false;
  }

  start() {
    this.running = true;
    const files = discoverDshSessionFiles(this.rootDir);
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
    const files = discoverDshSessionFiles(this.rootDir);
    const lines = this.tailer.pollFiles(files);
    const events = [];
    for (const item of lines) {
      const ev = parseDshLine(item.line, {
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
