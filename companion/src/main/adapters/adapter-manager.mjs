/**
 * Unified Adapter Manager:
 * - Strictly opt-in per agent (zero filesystem reads while disabled — P01/P02).
 * - Immediate stop & tailer reset when disabled or paused.
 * - Strict isolation between Live state (initialState('live')) and Demo state (initialState('demo')) (I08).
 * - Deduplicated user notifications (I06).
 */

import { EventEmitter } from 'node:events';
import { initialState, reduce, display } from '../../shared/state.mjs';
import { DshAdapter, defaultDshDir } from './dsh-adapter.mjs';
import { CodexAdapter, defaultCodexDir } from './codex-adapter.mjs';
import { KimiAdapter, defaultKimiDir } from './kimi-adapter.mjs';
import { ClaudeAdapter, defaultClaudeDir } from './claude-adapter.mjs';
import { OpencodeAdapter, defaultOpencodeDir } from './opencode-adapter.mjs';
import { DEMO_SCENARIO, makeDemoEvent } from './demo-player.mjs';
import { classifySafeTaskHint, isAllowlistedHint } from './task-summary.mjs';

const NOTIFY_STATUSES = new Set(['waiting', 'success', 'failed', 'quota_empty']);

export class AdapterManager extends EventEmitter {
  constructor({ pollIntervalMs = 1000 } = {}) {
    super();
    this.pollIntervalMs = pollIntervalMs;
    this.liveState = initialState('live');
    this.demoState = initialState('demo');
    this.demoActive = false;
    this.demoTimers = [];
    this.demoClipHint = null;
    this.demoTaskHint = null;
    this.paused = false;

    /** @type {Map<string, any>} */
    this.adapters = new Map();
    /** @type {Map<string, string>} bounded side-channel map of closed-allowlist Chinese task summaries */
    this.liveTaskHints = new Map();
    this.pollTimer = null;
    this.lastSnapshotJson = '';
    this.lastNotifiedMap = new Map(); // sessionKey -> last notified status:timestamp
  }

  _buildAdapter(key, customDir) {
    switch (key) {
      case 'deepseek-harness':
        return new DshAdapter({ rootDir: customDir || defaultDshDir() });
      case 'codex':
        return new CodexAdapter({ rootDir: customDir || defaultCodexDir(),
          wake: () => this.tick(Date.now(),'codex') });
      case 'kimi-code':
        return new KimiAdapter({ rootDir: customDir || defaultKimiDir() });
      case 'claude-code':
        return new ClaudeAdapter({ rootDir: customDir || defaultClaudeDir() });
      case 'opencode':
        return new OpencodeAdapter({ rootDir: customDir || defaultOpencodeDir() });
      default:
        return null;
    }
  }

  applySettings(settings) {
    this.paused = Boolean(settings.paused);
    if (this.paused && this.demoActive) this.stopDemo({silent:true});
    const enabledAgents = settings.agents || {};
    const dirs = settings.logDirectories || {};

    // Stop any adapter that is now disabled, paused, or changed directory
    for (const [key, adapter] of Array.from(this.adapters.entries())) {
      const wantEnabled = !this.paused && Boolean(enabledAgents[key]);
      const wantDir = dirs[key] || '';
      const currentDir = adapter._configuredDir || '';
      if (!wantEnabled || wantDir !== currentDir) {
        adapter.stop();
        this.adapters.delete(key);
        // Remove stale data from disabled or redirected providers immediately.
        for (const id of Object.keys(this.liveState.sessions)) {
          if (id.startsWith(key+':')) {
            delete this.liveState.sessions[id];
            this.liveTaskHints.delete(id);
            this.lastNotifiedMap.delete(id);
          }
        }
      }
    }

    // Start newly enabled adapters (only if not paused!)
    if (!this.paused) {
      for (const [key, enabled] of Object.entries(enabledAgents)) {
        if (enabled && !this.adapters.has(key)) {
          const adapter = this._buildAdapter(key, dirs[key]);
          if (adapter) {
            adapter._configuredDir = dirs[key] || '';
            adapter.start();
            this.adapters.set(key, adapter);
            for (const event of adapter.restored || []) {
              this.ingestLiveEvent(event,Date.now(),adapter.getTaskHint(event.sessionId),{silent:true,batch:true});
            }
          }
        }
      }
    }

    this._syncPollLoop();
    this.emitSnapshot(Date.now());
  }

  _syncPollLoop() {
    const needPolling = !this.paused && (this.adapters.size > 0 || Object.keys(this.liveState.sessions).length > 0);
    if (needPolling && !this.pollTimer) {
      this.pollTimer = setInterval(() => this.tick(Date.now()), this.pollIntervalMs);
    } else if (!needPolling && this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  /**
   * Inject a normalized live event (used by adapters & automated tests).
   * Optional taskHint is accepted ONLY if present in SAFE_TASK_HINTS closed allowlist!
   */
  ingestLiveEvent(event, nowMs = Date.now(), taskHint = null, {silent=false,batch=false}={}) {
    const res = reduce(this.liveState, event);
    if (!res.accepted) return res;
    this.liveState = res.state;

    const key = `${event.source}:${event.sessionId}`;
    for (const id of this.lastNotifiedMap.keys()) {
      if (!this.liveState.sessions[id]) this.lastNotifiedMap.delete(id);
    }
    const safeHint = isAllowlistedHint(taskHint) ? taskHint : classifySafeTaskHint({ status: event.status });
    this.liveTaskHints.set(key, safeHint);
    if (this.liveTaskHints.size > 256) {
      const oldestKey = this.liveTaskHints.keys().next().value;
      if (oldestKey) this.liveTaskHints.delete(oldestKey);
    }

    // Emit deduplicated notification for terminal / waiting / quota alerts
    if (!silent && NOTIFY_STATUSES.has(event.status) && !this.demoActive) {
      const sig = `${event.status}:${event.eventId}`;
      if (this.lastNotifiedMap.get(key) !== sig) {
        this.lastNotifiedMap.set(key, sig);
        this.emit('notify', {
          source: event.source,
          sessionId: event.sessionId,
          status: event.status,
          projectLabel: event.projectLabel ?? null,
          taskHint: safeHint,
          mode: 'live',
        });
      }
    }
    if (!batch) this.emitSnapshot(nowMs);
    return res;
  }

  tick(nowMs = Date.now(), only = null) {
    if (this.paused) return;
    for (const adapter of this.adapters.values()) {
      if (only && adapter.source !== only) continue;
      let events = [];
      try {
        events = adapter.poll(nowMs);
      } catch {
        events = [];
      }
      for (const ev of events) {
        const hint = typeof adapter.getTaskHint === 'function' ? adapter.getTaskHint(ev.sessionId) : null;
        this.ingestLiveEvent(ev, nowMs, hint,{batch:true});
      }
    }
    this.emitSnapshot(nowMs);
  }

  startDemo() {
    if (this.paused) return;
    this.stopDemo({ silent: true });
    this.demoActive = true;
    this.demoState = initialState('demo');
    this.demoClipHint = null;
    this.demoTaskHint = null;

    DEMO_SCENARIO.forEach((step, idx) => {
      const t = setTimeout(() => {
        if (!this.demoActive) return;
        const nowMs = Date.now();
        const ev = makeDemoEvent(step, idx, nowMs);
        const res = reduce(this.demoState, ev);
        if (res.accepted) {
          this.demoState = res.state;
          this.demoClipHint = step.clipHint;
          this.demoTaskHint = isAllowlistedHint(step.taskHint) ? step.taskHint : classifySafeTaskHint({ status: step.status });
          this.emitSnapshot(nowMs, true);
        }
        if (idx === DEMO_SCENARIO.length - 1) {
          const endTimer = setTimeout(() => this.stopDemo(), 2200);
          this.demoTimers.push(endTimer);
        }
      }, step.delayMs);
      this.demoTimers.push(t);
    });
  }

  stopDemo({ silent = false } = {}) {
    for (const t of this.demoTimers) clearTimeout(t);
    this.demoTimers = [];
    this.demoActive = false;
    this.demoState = initialState('demo');
    this.demoClipHint = null;
    this.demoTaskHint = null;
    if (!silent) {
      this.emitSnapshot(Date.now(), true);
    }
  }

  getSnapshot(nowMs = Date.now()) {
    if (this.demoActive) {
      const snap = display(this.demoState, nowMs);
      return {
        ...snap,
        clip: this.demoClipHint || snap.clip,
        taskHint: this.demoTaskHint || classifySafeTaskHint({ status: snap.status }),
        demoActive: true,
        activeAdapters: Array.from(this.adapters.keys()),
      };
    }
    const snap = display(this.liveState, nowMs);
    const primaryKey = snap.source && snap.sessionId ? `${snap.source}:${snap.sessionId}` : null;
    const primaryHint =
      (primaryKey && this.liveTaskHints.get(primaryKey)) ||
      classifySafeTaskHint({ status: snap.status });
    const sessions = (snap.sessions || []).map((s) => ({
      ...s,
      taskHint: this.liveTaskHints.get(`${s.source}:${s.sessionId}`) || classifySafeTaskHint({ status: s.status }),
    }));
    return {
      ...snap,
      sessions,
      taskHint: snap.stale ? classifySafeTaskHint({status:snap.status}) : primaryHint,
      pendingQuestion: snap.source==='codex' && Boolean(this.adapters.get('codex')?.questions.has(snap.sessionId)),
      demoActive: false,
      activeAdapters: Array.from(this.adapters.keys()),
    };
  }

  emitSnapshot(nowMs = Date.now(), force = false) {
    const snap = this.getSnapshot(nowMs);
    const sig = JSON.stringify({
      mode: snap.mode,
      status: snap.status,
      clip: snap.clip,
      source: snap.source,
      sessionId: snap.sessionId,
      projectLabel: snap.projectLabel,
      taskHint: snap.taskHint,
      stale: snap.stale,
      pendingQuestion: snap.pendingQuestion,
      elapsedSeconds: Math.floor(snap.elapsedMs / 1000),
      sessions: snap.sessions,
      sessionCount: snap.sessionCount,
      demoActive: snap.demoActive,
      activeAdapters: snap.activeAdapters,
    });
    if (force || sig !== this.lastSnapshotJson) {
      this.lastSnapshotJson = sig;
      this.emit('snapshot', snap);
    }
  }

  dispose() {
    this.stopDemo({ silent: true });
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const adapter of this.adapters.values()) {
      adapter.stop();
    }
    this.adapters.clear();
  }
}
