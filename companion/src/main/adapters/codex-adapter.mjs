/**
 * OpenAI Codex local session adapter (P0).
 * Reads ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl[.zst] ONLY when enabled.
 * Strictly emits redacted normalized events conforming to contracts/agent_event.schema.json.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sanitizeProjectLabel, sanitizeSessionId } from '../../shared/state.mjs';
import { CodexFeed } from './codex-feed.mjs';
import { classifySafeTaskHint } from './task-summary.mjs';

const QUOTA_RE = /(insufficient[_\s-]?quota|usage[_\s-]?limit[_\s-]?reached|quota[_\s-]?(exceeded|exhausted|empty)|billing[_\s-]?hard[_\s-]?limit)/i;

export function defaultCodexDir() {
  return path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), 'sessions');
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

export function parseCodexLine(line, { filePath = '', lineIndex = 0, nowMs = Date.now(), sessionMetaCache = null, taskHints = null, questions = null } = {}) {
  if (typeof line !== 'string' || line.length>128*1024) return null;
  const fallbackSid = sessionIdFromFilename(filePath || 'rollout-codex.jsonl');
  let obj;
  try {
    obj = JSON.parse(line);
  } catch {
    // Invalid records and mid-rotation fragments are not agent failures.
    return null;
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;

  const topType = String(obj.type ?? '').toLowerCase();
  const payload = obj.payload && typeof obj.payload === 'object' ? obj.payload : obj;
  let subType = String(payload.type ?? obj.event ?? '').toLowerCase();
  let toolName = String(payload.name ?? payload.tool_name ?? payload.tool ?? obj.name ?? '').toLowerCase();
  const item = payload.item;
  const sid = sanitizeSessionId(String(payload.session_id ?? obj.session_id ?? fallbackSid)) || fallbackSid;
  if (['function_call','custom_tool_call','tool_call'].includes(subType) &&
      /(^|[.\/:])request_user_input(_async)?$/.test(toolName)) {
    subType='request_user_input';
    if(toolName.endsWith('_async')) questions?.add(sid);
  }
  if (subType==='item_started' || subType==='item_completed') {
    const kind=String(item?.type ?? '').replaceAll('_','').toLowerCase();
    if(kind==='usermessage') subType='user_message';
    else if(kind==='agentmessage' && item?.questions?.length) {
      if (questions?.has(sid)) return null;
      questions?.add(sid);
      subType='request_user_input';
    } else if(kind==='reasoning') subType='reasoning';
    else if(kind==='commandexecution') subType='exec_command_begin';
    else if(kind==='filechange') subType='patch_apply_begin';
    else if(kind==='mcptoolcall') subType='mcp_tool_call_begin';
    else if(kind==='imageview') {subType='tool_call';toolName='view_image';}
    else if(kind==='websearch') {subType='tool_call';toolName='web_search';}
    else return null;
  }
  if (subType==='message' && payload.role==='user') subType='user_message';
  if (subType==='web_search_call') {subType='tool_call';toolName='web_search';}
  // A tool return (including a command with an error) never completes a turn.
  if (subType.endsWith('_output')) return null;
  if (['user_message','task_started','turn_started','turn_aborted','task_cancelled'].includes(subType))
    questions?.delete(sid);
  const timestampMs = parseTimestamp(obj, nowMs);

  // Cache safe project basename from session_meta without ever forwarding full cwd!
  if (['session_meta','turn_context'].includes(topType) && payload.cwd && sessionMetaCache) {
    const label = sanitizeProjectLabel(String(payload.cwd));
    if (label) sessionMetaCache.set(filePath, label);
    return null;
  }

  const projectLabel =
    sanitizeProjectLabel(payload.projectLabel ?? payload.cwd) ??
    (sessionMetaCache ? sessionMetaCache.get(filePath) : undefined);

  let eventId = `codex-${sanitizeSessionId(String(obj.id ?? payload.call_id ?? `${lineIndex}-${timestampMs}`)) || lineIndex}`.slice(0, 128);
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
    if (questions?.has(sid)) return null;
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

  if (status==='success' && payload.turn_id)
    eventId='done-'+sanitizeSessionId(String(payload.turn_id)).slice(-112);
  if (['failed','cancelled','quota_empty','idle'].includes(status))questions?.delete(sid);
  if (taskHints) {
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
  constructor({ rootDir=defaultCodexDir(), wake=null }={}) {
    this.source='codex';
    this.rootDir=rootDir;
    this.feed=new CodexFeed(rootDir,discoverCodexSessionFiles,wake);
    this.sessionMetaCache=new Map();
    this.taskHints=new Map();
    this.questions=new Set();
    this.restored=[];
    this.running=false;
  }

  parse(filePath,line,lineIndex,nowMs) {
    return parseCodexLine(line,{filePath,lineIndex,nowMs,
      sessionMetaCache:this.sessionMetaCache,taskHints:this.taskHints,questions:this.questions});
  }

  start() {
    this.running=true;
    const latest=new Map();
    const now=Date.now();
    this.feed.start((file,line,i)=>{
      const event=this.parse(file,line,i,now);
      if(event)latest.set(event.sessionId,event);
    });
    // In particular never replay a completion, failure, notification or count.
    this.restored=[...latest.values()].filter(e=>['thinking','running','waiting'].includes(e.status)
      && now-e.timestampMs<120000 && e.timestampMs<=now+5000);
    for(const e of this.restored)this.attachLabel(e);
  }

  attachLabel(event) {
    if (!event.projectLabel)for(const [file,label] of this.sessionMetaCache) {
      if(sessionIdFromFilename(file)===event.sessionId)event.projectLabel=label;
    }
    return event;
  }

  stop() {
    this.running=false;
    this.feed.stop();
    this.sessionMetaCache.clear();
    this.taskHints.clear();
    this.questions.clear();
    this.restored=[];
  }

  getTaskHint(sessionId) { return this.taskHints.get(sessionId) ?? null; }

  poll(nowMs=Date.now()) {
    if(!this.running)return [];
    const events=[];
    this.feed.poll((file,line,i)=>{
      const ev=this.parse(file,line,i,nowMs);
      if(ev)events.push(ev);
    });
    for(const file of this.sessionMetaCache.keys()) {
      if(!this.feed.tracked.has(file))this.sessionMetaCache.delete(file);
    }
    while(this.taskHints.size>64)this.taskHints.delete(this.taskHints.keys().next().value);
    while(this.questions.size>64)this.questions.delete(this.questions.keys().next().value);
    return events.map(e=>this.attachLabel(e));
  }
}
