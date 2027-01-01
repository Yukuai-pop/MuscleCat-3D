/**
 * Strict settings schema, defaults, sanitization & migration.
 * Enforces P01 privacy defaults: no monitoring, no telemetry, no autostart, no network.
 */

import { DEFAULT_GIFT_MESSAGE, DEFAULT_PET_NAME } from './constants.mjs';

export const AGENT_KEYS = Object.freeze([
  'deepseek-harness',
  'codex',
  'kimi-code',
  'claude-code',
  'opencode',
]);

export function createDefaultSettings() {
  return {
    schemaVersion: 1,
    petName: DEFAULT_PET_NAME,
    mode: 'companion',
    scale: 1.0,
    alwaysOnTop: true,
    muted: true,
    activitiesEnabled: true,
    activityIntensity: 'normal', // 'calm' | 'normal' | 'lively'
    showBubbles: true,
    launchAtLogin: false,
    hideOnFullscreen: false,
    telemetryEnabled: false,
    paused: false,
    giftSeen: false,
    giftMessage: DEFAULT_GIFT_MESSAGE,
    easterEggsEnabled: false,
    agents: {
      'deepseek-harness': false,
      codex: false,
      'kimi-code': false,
      'claude-code': false,
      opencode: false,
    },
    logDirectories: {},
    registeredWorkspaces: [], // [{ label: string, path: string }] — ONLY user-registered folders may be opened!
    position: null, // { x: number, y: number, displayId?: number }
    workoutCount: 0, // P1: local real completed training counter (zero token tracking)
  };
}

export function sanitizeSettings(raw, base = createDefaultSettings()) {
  const out = structuredClone(base);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;

  if (typeof raw.petName === 'string') {
    const clean = raw.petName.replace(/[\r\n\0]/g, '').trim().slice(0, 32);
    if (clean) out.petName = clean;
  }
  if (raw.mode === 'companion' || raw.mode === 'agent') {
    out.mode = raw.mode;
  }
  if (typeof raw.scale === 'number' && Number.isFinite(raw.scale)) {
    out.scale = Math.round(Math.min(1.5, Math.max(0.7, raw.scale)) * 100) / 100;
  }
  for (const boolKey of [
    'alwaysOnTop',
    'muted',
    'activitiesEnabled',
    'showBubbles',
    'launchAtLogin',
    'hideOnFullscreen',
    'paused',
    'giftSeen',
    'easterEggsEnabled',
  ]) {
    if (typeof raw[boolKey] === 'boolean') out[boolKey] = raw[boolKey];
  }
  // Telemetry is permanently disabled by design (no cloud/reporting exists)
  out.telemetryEnabled = false;

  if (['calm', 'normal', 'lively'].includes(raw.activityIntensity)) {
    out.activityIntensity = raw.activityIntensity;
  }
  if (typeof raw.giftMessage === 'string') {
    const clean = raw.giftMessage.replace(/\0/g, '').trim().slice(0, 240);
    if (clean) out.giftMessage = clean;
  }
  if (raw.agents && typeof raw.agents === 'object' && !Array.isArray(raw.agents)) {
    for (const k of AGENT_KEYS) {
      if (typeof raw.agents[k] === 'boolean') {
        out.agents[k] = raw.agents[k];
      }
    }
  }
  if (raw.logDirectories && typeof raw.logDirectories === 'object' && !Array.isArray(raw.logDirectories)) {
    const cleanDirs = {};
    for (const k of AGENT_KEYS) {
      if (typeof raw.logDirectories[k] === 'string') {
        const p = raw.logDirectories[k].replace(/[\r\n\0]/g, '').trim().slice(0, 512);
        if (p) cleanDirs[k] = p;
      }
    }
    out.logDirectories = cleanDirs;
  }
  if (Array.isArray(raw.registeredWorkspaces)) {
    const seen = new Set();
    const list = [];
    for (const item of raw.registeredWorkspaces.slice(0, 32)) {
      if (!item || typeof item !== 'object') continue;
      const label = typeof item.label === 'string' ? item.label.replace(/[\/\\\r\n\0]/g, '').trim().slice(0, 80) : '';
      const dir = typeof item.path === 'string' ? item.path.replace(/[\r\n\0]/g, '').trim().slice(0, 512) : '';
      if (label && dir && !seen.has(label.toLowerCase())) {
        seen.add(label.toLowerCase());
        list.push({ label, path: dir });
      }
    }
    out.registeredWorkspaces = list;
  }
  if (raw.position === null) {
    out.position = null;
  } else if (
    raw.position &&
    typeof raw.position === 'object' &&
    Number.isFinite(raw.position.x) &&
    Number.isFinite(raw.position.y)
  ) {
    out.position = {
      x: Math.round(raw.position.x),
      y: Math.round(raw.position.y),
      ...(Number.isFinite(raw.position.displayId) ? { displayId: raw.position.displayId } : {}),
    };
  }
  if (Number.isSafeInteger(raw.workoutCount) && raw.workoutCount >= 0) {
    out.workoutCount = raw.workoutCount;
  }
  return out;
}

export function anyAgentEnabled(settings) {
  return AGENT_KEYS.some((k) => Boolean(settings?.agents?.[k]));
}
