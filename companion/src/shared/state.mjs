/**
 * MuscleCat normalized agent event reducer & contract validator.
 * Strictly conforms to contracts/agent_event.schema.json and starter/state.mjs.
 * Zero external dependencies; pure deterministic state transitions.
 */

export const STATUSES = Object.freeze(
  new Set(['idle', 'thinking', 'running', 'waiting', 'success', 'failed', 'quota_empty', 'cancelled', 'unknown'])
);
export const SOURCES = Object.freeze(
  new Set(['deepseek-harness', 'codex', 'kimi-code', 'claude-code', 'opencode', 'fixture'])
);
export const EVIDENCE = Object.freeze(
  new Set([
    'explicit-event',
    'tool-event',
    'session-start',
    'session-inactive',
    'explicit-limit',
    'parse-error',
    'cancelled-event',
    'fixture',
  ])
);
const ALLOWED = new Set([
  'source',
  'sessionId',
  'status',
  'timestampMs',
  'eventId',
  'evidence',
  'mode',
  'projectLabel',
]);
const PRIORITY = Object.freeze({
  waiting: 7,
  quota_empty: 6,
  failed: 6,
  running: 5,
  thinking: 5,
  success: 4,
  cancelled: 3,
  unknown: 2,
  idle: 1,
});
const ACTIVE = new Set(['thinking', 'running']);
const TERMINAL = new Set(['success', 'failed', 'cancelled']);

export const CLIPS = Object.freeze({
  idle: 'idle',
  thinking: 'thinking',
  running: 'curl',
  waiting: 'waiting',
  success: 'success',
  failed: 'failed',
  quota_empty: 'quota_empty',
  cancelled: 'idle',
  unknown: 'idle',
});

export function initialState(mode = 'live') {
  if (!['live', 'demo'].includes(mode)) throw new TypeError('Invalid mode');
  return { mode, sessions: Object.create(null) };
}

/**
 * Sanitize a safe basename label (strips paths, drives, control chars, caps length <= 80).
 * Never lets raw absolute paths enter normalized events.
 */
export function sanitizeProjectLabel(raw) {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  // Extract safe last path segment if given a workspace slug or path
  const seg = trimmed
    .replace(/^--/, '')
    .replace(/--$/, '')
    .split(/[\/\\]+/)
    .filter(Boolean)
    .pop();
  if (!seg) return undefined;
  const clean = seg.replace(/[\r\n\t\0\/\\]/g, '').slice(0, 80).trim();
  return clean || undefined;
}

/**
 * Sanitize a session identifier into ^[A-Za-z0-9_-]{1,128}$ (never contains path separators).
 */
export function sanitizeSessionId(raw) {
  if (typeof raw !== 'string') return '';
  const clean = raw.replace(/[^A-Za-z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '').slice(0, 128);
  return clean;
}

export function validate(event, mode) {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return false;
  if (Object.keys(event).some((k) => !ALLOWED.has(k))) return false;
  if (
    event.mode !== mode ||
    !SOURCES.has(event.source) ||
    !STATUSES.has(event.status) ||
    !EVIDENCE.has(event.evidence)
  ) {
    return false;
  }
  if (
    !/^[A-Za-z0-9_-]{1,128}$/.test(event.sessionId ?? '') ||
    typeof event.eventId !== 'string' ||
    !event.eventId.length ||
    event.eventId.length > 128 ||
    !Number.isSafeInteger(event.timestampMs) ||
    event.timestampMs < 0
  ) {
    return false;
  }
  if (
    event.projectLabel !== undefined &&
    (typeof event.projectLabel !== 'string' ||
      event.projectLabel.length > 80 ||
      /[\/\\\r\n]/.test(event.projectLabel))
  ) {
    return false;
  }
  if (mode === 'demo' && (event.source !== 'fixture' || event.evidence !== 'fixture')) return false;
  if (mode === 'live' && (event.source === 'fixture' || event.evidence === 'fixture')) return false;
  if (mode === 'live' && event.status === 'quota_empty' && event.evidence !== 'explicit-limit') return false;
  if (mode === 'live' && event.status === 'waiting' && event.evidence !== 'explicit-event') return false;
  return true;
}

export function reduce(state, event) {
  if (!validate(event, state.mode)) {
    return { state, accepted: false, reason: 'invalid-or-wrong-mode' };
  }
  const key = event.source + ':' + event.sessionId;
  const old = state.sessions[key];
  if (old?.recentIds.includes(event.eventId)) {
    return { state, accepted: false, reason: 'duplicate' };
  }
  if (old && event.timestampMs < old.timestampMs) {
    return { state, accepted: false, reason: 'older' };
  }
  const startedAtMs =
    old && ACTIVE.has(old.status) && ACTIVE.has(event.status)
      ? old.startedAtMs ?? old.timestampMs
      : event.timestampMs;

  const session = {
    ...event,
    startedAtMs,
    recentIds: [...(old?.recentIds ?? []), event.eventId].slice(-64),
  };

  // Bound memory to <= 256 sessions; preserve active waiting sessions first, then recency.
  const all = Object.entries({ ...state.sessions, [key]: session }).sort(
    (a, b) =>
      Number(b[1].status === 'waiting') - Number(a[1].status === 'waiting') ||
      b[1].timestampMs - a[1].timestampMs
  );
  const sessions = Object.assign(Object.create(null), Object.fromEntries(all.slice(0, 256)));
  return { state: { ...state, sessions }, accepted: true };
}

export function display(
  state,
  nowMs,
  { activeTimeoutMs = 120000, terminalTimeoutMs = 45000, waitingStaleMs = 300000 } = {}
) {
  // Keep a stale prompt visible if it is the only session, but never let
  // an old request or quota warning hide a newer live task indefinitely.
  const priority = s => s.stale && ['waiting','quota_empty'].includes(s.status) ? 2 : PRIORITY[s.status];
  const eligible = Object.values(state.sessions)
    .map((s) => {
      const age = Math.max(0, nowMs - s.timestampMs);
      if (ACTIVE.has(s.status) && age > activeTimeoutMs) return { ...s, status: 'unknown', stale: true };
      if (TERMINAL.has(s.status) && age > terminalTimeoutMs) return { ...s, status: 'idle', stale: true };
      if (['waiting','quota_empty'].includes(s.status) && age > waitingStaleMs) return { ...s, stale: true };
      return { ...s, stale: false };
    })
    .sort((a, b) => priority(b) - priority(a) || b.timestampMs - a.timestampMs);

  const s = eligible[0];
  const status = s?.status ?? 'idle';
  const elapsedMs = s && ACTIVE.has(status) ? Math.max(0, nowMs - (s.startedAtMs ?? s.timestampMs)) : 0;

  return {
    mode: state.mode,
    status,
    clip: CLIPS[status],
    source: s?.source ?? null,
    sessionId: s?.sessionId ?? null,
    projectLabel: s?.projectLabel ?? null,
    stale: !!s?.stale,
    elapsedMs,
    sessionCount: eligible.filter((x) => x.status !== 'idle').length,
    sessions: eligible.slice(0, 8).map((x) => ({
      source: x.source,
      sessionId: x.sessionId,
      status: x.status,
      projectLabel: x.projectLabel ?? null,
      stale: !!x.stale,
      timestampMs: x.timestampMs,
    })),
  };
}
