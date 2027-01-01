/**
 * Kimi Code local session adapter (P0).
 * Reads ~/.kimi-code/sessions (or KIMI_CODE_HOME override) wire.jsonl / agents/main/wire.jsonl ONLY when enabled.
 * Excludes subagent wire logs to avoid duplicate alerts. Strictly redacts all prompts/paths.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sanitizeProjectLabel, sanitizeSessionId } from '../../shared/state.mjs';
import { IncrementalLogTailer } from './log-tailer.mjs';
import { classifySafeTaskHint } from './task-summary.mjs';

const QUOTA_RE = /(quota[_\s-]?(exceeded|exhausted|empty)|insufficient[_\s-]?balance|credit[_\s-]?exhausted|limit[_\s-]?exhausted)/i;

export function defaultKimiDir() {
  const envHome = process.env.KIMI_CODE_HOME || process.env.KIMI_SHARE_DIR;
  if (envHome) return path.join(envHome, 'sessions');
  return path.join(os.homedir(), '.kimi-code', 'sessions');
}

export function discoverKimiSessionFiles(rootDir, maxFiles = 24) {
  const results = [];
  if (!rootDir || !fs.existsSync(rootDir)) return results;

  function walk(dir, depth) {
    if (depth > 5) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        // Exclude subagents & cache directories to prevent duplicate subagent noise
        if (/^(subagents|\.index-cache|cache)$/i.test(ent.name)) continue;
        if (path.basename(dir).toLowerCase() === 'agents' && ent.name.toLowerCase() !== 'main') continue;
        walk(full, depth + 1);
      } else if (ent.isFile() && /^wire\.jsonl$/i.test(ent.name)) {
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

function sessionIdFromWirePath(filePath) {
  // Handle .../sessions/<ws>/<sessionId>/agents/main/wire.jsonl or .../<sessionId>/wire.jsonl
  const parts = filePath.split(/[\/\\]+/).filter(Boolean);
  const idx = parts.lastIndexOf('agents');
  const candidate = idx > 0 ? parts[idx - 1] : parts[parts.length - 2] ?? 'kimi_session';
  return sanitizeSessionId(candidate) || 'kimi_session';
}

function parseTimestamp(obj, fallbackMs) {
  const raw = obj.timestampMs ?? obj.timestamp ?? obj.ts ?? obj.message?.timestamp;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === 'string') {
    const parsed = Date.parse(raw);
    if (!Number.isNaN(parsed) && parsed >= 0) return parsed;
  }
  return fallbackMs;
}

export function parseKimiLine(line, { filePath = '', lineIndex = 0, nowMs = Date.now(), taskHints = null } = {}) {
  const fallbackSid = sessionIdFromWirePath(filePath || 'kimi/wire.jsonl');
  let obj;
  try {
    obj = JSON.parse(line);
  } catch {
    return {
      source: 'kimi-code',
      sessionId: fallbackSid,
      status: 'unknown',
      timestampMs: Math.round(nowMs),
      eventId: `kimi-parseerr-${fallbackSid}-${lineIndex}`,
      evidence: 'parse-error',
      mode: 'live',
    };
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

  const msg = obj.message && typeof obj.message === 'object' ? obj.message : obj;
  const rawType = String(msg.type ?? obj.type ?? obj.event ?? '').toLowerCase();
  const payload = msg.payload && typeof msg.payload === 'object' ? msg.payload : msg;
  const sid = sanitizeSessionId(String(obj.sessionId ?? payload.session_id ?? fallbackSid)) || fallbackSid;
  const projectLabel = sanitizeProjectLabel(payload.projectLabel ?? payload.workspaceName);
  const timestampMs = parseTimestamp(obj, nowMs);
  const eventId = `kimi-${sanitizeSessionId(String(obj.id ?? msg.id ?? `${lineIndex}-${timestampMs}`)) || lineIndex}`.slice(0, 128);
  const errCode = String(payload.code ?? payload.error?.code ?? payload.reason ?? '');

  let status = null;
  let evidence = null;

  if (QUOTA_RE.test(errCode) || rawType === 'quotaexceeded' || rawType === 'quota_empty') {
    status = 'quota_empty';
    evidence = 'explicit-limit';
  } else if (rawType === 'approvalrequest' || rawType === 'approval_request' || rawType === 'waiting_approval') {
    status = 'waiting';
    evidence = 'explicit-event';
  } else if (rawType === 'turncancelled' || rawType === 'turn_cancelled' || rawType === 'cancelled') {
    status = 'cancelled';
    evidence = 'cancelled-event';
  } else if (rawType === 'error' || rawType === 'turnfailed' || rawType === 'stepfailed') {
    status = 'failed';
    evidence = 'explicit-event';
  } else if (rawType === 'turnend' || rawType === 'turn_end' || rawType === 'completed') {
    status = 'success';
    evidence = 'explicit-event';
  } else if (rawType === 'toolcall' || rawType === 'tool_call' || rawType === 'toolresult' || rawType === 'tool_result') {
    status = 'running';
    evidence = 'tool-event';
  } else if (rawType === 'turnbegin' || rawType === 'turn_begin' || rawType === 'stepbegin' || rawType === 'step_begin' || rawType === 'thinkingpart') {
    status = 'thinking';
    evidence = rawType.includes('turn') ? 'session-start' : 'explicit-event';
  } else if (rawType === 'idle' || rawType === 'session_inactive') {
    status = 'idle';
    evidence = 'session-inactive';
  } else {
    return null;
  }

  if (taskHints) {
    const toolName = String(payload.name ?? payload.tool_name ?? payload.tool ?? msg.name ?? '');
    taskHints.set(sid, classifySafeTaskHint({ status, rawType, toolName }));
  }

  return {
    source: 'kimi-code',
    sessionId: sid,
    status,
    timestampMs,
    eventId,
    evidence,
    mode: 'live',
    ...(projectLabel ? { projectLabel } : {}),
  };
}

export class KimiAdapter {
  constructor({ rootDir = defaultKimiDir() } = {}) {
    this.source = 'kimi-code';
    this.rootDir = rootDir;
    this.tailer = new IncrementalLogTailer();
    this.taskHints = new Map();
    this.running = false;
  }

  start() {
    this.running = true;
    const files = discoverKimiSessionFiles(this.rootDir);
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
    const files = discoverKimiSessionFiles(this.rootDir);
    const lines = this.tailer.pollFiles(files);
    const events = [];
    for (const item of lines) {
      const ev = parseKimiLine(item.line, {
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
