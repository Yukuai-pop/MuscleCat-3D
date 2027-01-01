import { Motion } from '../shared/motion.mjs';
/**
 * MuscleCat Renderer:
 * - Sprite-sheet WebP atlas animator with throttled frame budget & hidden-window zero-CPU pause
 * - Pixel-accurate alpha hit-testing so transparent window regions pass clicks cleanly to desktop
 * - Custom DPI-safe dragging + click-to-pet + autonomous companion activities (walk/sleep/workout)
 * - Floating status bubble & one-time New Year greeting card
 */

import {
  DEFAULT_GIFT_ATTRIBUTION,
  DEFAULT_GIFT_MESSAGE,
  OPTIONAL_EASTER_EGGS,
  STATUS_COPY,
  SOURCE_LABELS,
  WORKOUT_CLIPS,
} from '../shared/constants.mjs';

const canvas = document.getElementById('pet-canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true });

const bubbleEl = document.getElementById('bubble');
const bubbleBadge = document.getElementById('bubble-badge');
const bubbleSource = document.getElementById('bubble-source');
const bubbleElapsed = document.getElementById('bubble-elapsed');
const bubbleText = document.getElementById('bubble-text');
const bubbleFooter = document.getElementById('bubble-footer');
const btnOpenWs = document.getElementById('btn-open-workspace');
const bubbleExtra = document.getElementById('bubble-extra');

const giftCard = document.getElementById('gift-card');
const giftBody = document.getElementById('gift-body');
const giftAttr = document.getElementById('gift-attr');
const btnCloseGift = document.getElementById('btn-close-gift');
const btnGiftOk = document.getElementById('btn-gift-ok');

const api = window.musclecat;

let config = null;
let manifest = null;
let clipMetaMap = new Map(); // clipId -> meta
const atlasCache = new Map();
let loadingClips = new Set();
let giftOpenedManually = false;
let transientUntil = 0;
let agentSnap = { mode: 'live', status: 'idle', clip: 'idle', source: null, sessionId: null, projectLabel: null, stale: false, elapsedMs: 0, sessionCount: 0, demoActive: false };

let isWindowVisible = true;
let activeClipId = 'idle';
let frameIdx = 0;
let lastFrameAt = 0;
let rafId = null;

// Autonomous companion & one-shot override state
let overrideClip = null; // { clipId, untilMs, holdLast }
let autonomousTimer = null;
let bubbleHideTimer = null;
let workoutSwitchTimer = null;
let activeRunningWorkoutIdx = 0;
let walkDir = 1; // +1 right, -1 left
const motion = new Motion(clipMetaMap);
let stride = 0;
let lastPoint = null;

// Drag & hit-test state
let isPointerDown = false;
let isDragging = false;
let downScreenX = 0;
let downScreenY = 0;
let lastScreenX = 0;
let lastScreenY = 0;
let lastInteractive = false;

function formatElapsed(ms) {
  if (!ms || ms < 1000) return '';
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  return `${min}m${sec % 60}s`;
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function evictUnusedAtlases(keepIds) {
  for (const [id, entry] of atlasCache.entries()) {
    if (keepIds.has(id)) continue;
    try {
      entry.bmp?.close?.();
    } catch {
      // ignore
    }
    atlasCache.delete(id);
  }
}

async function ensureClipLoaded(clipId) {
  if (!clipId || !clipMetaMap.has(clipId)) return null;
  if (atlasCache.has(clipId)) {
    // Refresh LRU order
    const existing = atlasCache.get(clipId);
    atlasCache.delete(clipId);
    atlasCache.set(clipId, existing);
    return existing;
  }
  if (loadingClips.has(clipId)) return null;
  loadingClips.add(clipId);
  try {
    const meta = clipMetaMap.get(clipId);
    const rel = meta.files?.[0];
    if (!rel) return null;
    const img = await loadImage(`../../assets/pet/${rel}`);
    if (!img) return null;
    if (!isWindowVisible && clipId !== 'idle') return null;
    let bmp = img;
    if (typeof createImageBitmap === 'function') {
      try {
        bmp = await createImageBitmap(img);
        img.src = '';
      } catch {
        bmp = img;
      }
    }
    const entry = { meta, bmp };
    atlasCache.set(clipId, entry);
    evictUnusedAtlases(new Set(['idle', activeClipId, clipId]));
    if (clipId === activeClipId) {
      drawCurrentFrame();
    }
    return entry;
  } finally {
    loadingClips.delete(clipId);
  }
}

async function loadManifestAndIdle() {
  manifest = await api.getAssetManifest();
  if (!manifest || !Array.isArray(manifest.clips)) return;
  for (const clip of manifest.clips) {
    if (clip?.id && clip.files?.length) {
      clipMetaMap.set(clip.id, clip);
    }
  }
  // Load ONLY idle at startup so Memory/GPU footprint stays ultra-light (D07)!
  if (clipMetaMap.has('idle')) {
    await ensureClipLoaded('idle');
  }
}

function pickDesiredClip(nowMs) {
  if (config?.paused) return 'idle';

  // One-shot or user-triggered action override (pet, gift, manual workout)
  if (overrideClip) {
    if (nowMs < overrideClip.untilMs) {
      return overrideClip.clipId;
    }
    overrideClip = null;
  }

  // Active Agent / Demo state takes precedence over idle companion wander
  if (agentSnap && agentSnap.status !== 'idle') {
    if (agentSnap.demoActive && agentSnap.clip && clipMetaMap.has(agentSnap.clip)) {
      return agentSnap.clip;
    }
    if (agentSnap.status === 'running') {
      // Smoothly cycle curl / bench_press / squat during long running sessions!
      const c = WORKOUT_CLIPS[activeRunningWorkoutIdx % WORKOUT_CLIPS.length];
      return clipMetaMap.has(c) ? c : 'curl';
    }
    return clipMetaMap.has(agentSnap.clip) ? agentSnap.clip : 'idle';
  }

  return 'idle';
}

function drawCurrentFrame() {
  const entry = atlasCache.get(activeClipId) || atlasCache.get('idle');
  if (!entry) return;
  const { meta, bmp } = entry;
  const cols = meta.cols || 1;
  const fw = meta.frameWidth || 448;
  const fh = meta.frameHeight || 448;
  const idx = Math.max(0, Math.min(meta.frames - 1, frameIdx));
  const c = idx % cols;
  const r = Math.floor(idx / cols);

  if (canvas.width !== fw || canvas.height !== fh) {
    canvas.width = fw;
    canvas.height = fh;
  }
  ctx.clearRect(0, 0, fw, fh);
  canvas.dataset.clip = activeClipId;
  canvas.dataset.frame = String(idx);
  ctx.drawImage(bmp, c * fw, r * fh, fw, fh, 0, 0, fw, fh);
}

function loop(nowMs) {
  rafId = null;
  if (!isWindowVisible || config?.paused) return;
  const interval = 1000/30;
  if (nowMs - lastFrameAt >= interval - .15) {
    const elapsed = Math.min(4,Math.floor((nowMs-lastFrameAt+.15)/interval));
    lastFrameAt = Math.max(nowMs-interval,lastFrameAt+elapsed*interval);
    const desired = pickDesiredClip(Date.now());
    if (!atlasCache.has(desired)) ensureClipLoaded(desired);
    if (!atlasCache.has(activeClipId)) ensureClipLoaded(activeClipId);
    if (atlasCache.has(activeClipId) && atlasCache.has(desired) && !isDragging) {
      for (let i=0;i<elapsed;i++) {
        stride += motion.tick(desired)*canvas.clientWidth;
        if (motion.id !== activeClipId) {
          activeClipId = motion.id;
          evictUnusedAtlases(new Set(['idle',activeClipId,desired]));
          // Start counting a queued action only once the previous pose settles.
          if (overrideClip?.clipId === activeClipId && overrideClip.untilMs === Infinity)
            overrideClip.untilMs = Date.now()+overrideClip.durationMs;
        }
      }
      if (Math.abs(stride) >= 1) {
        const px = Math.trunc(stride);
        api.moveWindowBy(px,0,true);
        stride -= px;
      }
      frameIdx = motion.index;
      drawCurrentFrame();
      if (lastPoint) updateInteractive(...lastPoint);
    }
  }
  rafId = requestAnimationFrame(loop);
}

function ensureAnimationLoop() {
  if (!isWindowVisible || config?.paused) {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    return;
  }
  if (rafId === null) {
    lastFrameAt = performance.now();
    rafId = requestAnimationFrame(loop);
  }
}

// --- Floating Status Bubble & Gift Card ---
function showTransientBubble(badge, text, durationMs = 3600) {
  if (!config?.showBubbles || !giftCard.classList.contains('hidden')) return;
  clearTimeout(bubbleHideTimer);
  transientUntil = Date.now()+durationMs;
  bubbleEl.className = 'bubble';
  bubbleBadge.textContent = badge;
  bubbleSource.textContent = '';
  bubbleElapsed.textContent = '';
  bubbleText.textContent = text;
  bubbleFooter.classList.add('hidden');
  bubbleEl.classList.remove('hidden');

  bubbleHideTimer = setTimeout(() => {
    refreshBubbleFromAgentState();
  }, durationMs);
}

function refreshBubbleFromAgentState() {
  if (!config?.showBubbles || !giftCard.classList.contains('hidden')) {
    bubbleEl.classList.add('hidden');
    return;
  }
  if (!agentSnap || agentSnap.status === 'idle') {
    bubbleEl.classList.add('hidden');
    return;
  }

  const copy = STATUS_COPY[agentSnap.status] || STATUS_COPY.unknown;
  const baseSrc = agentSnap.demoActive
    ? '模拟演示'
    : SOURCE_LABELS[agentSnap.source] || '';
  const srcLabel =
    !agentSnap.demoActive && agentSnap.projectLabel
      ? `${baseSrc} · ${agentSnap.projectLabel}`
      : baseSrc;

  bubbleEl.className = `bubble tone-${copy.tone}${agentSnap.demoActive ? ' demo' : ''}`;
  bubbleBadge.textContent = agentSnap.demoActive ? `演示·${copy.badge}` : copy.badge;
  bubbleSource.textContent = srcLabel;
  bubbleElapsed.textContent = formatElapsed(agentSnap.elapsedMs);

  // Concise privacy-safe task summary (e.g., Codex / DeepSeek Harness current phase!)
  let text = agentSnap.taskHint || copy.text;
  if (agentSnap.status === 'waiting' && agentSnap.stale) {
    text = '等待确认时间较长，状态可能已过期';
  } else if (agentSnap.status === 'unknown') {
    text = '暂未收到新事件，状态未知';
  }
  bubbleText.textContent = text;

  const hasProject = Boolean(agentSnap.projectLabel && !agentSnap.demoActive);
  // If another Agent (e.g., both Codex & DeepSeek Harness) is also active, show a compact 1-line glimpse!
  const otherActive = (agentSnap.sessions || []).find(
    (s) => s.status !== 'idle' && (s.source !== agentSnap.source || s.sessionId !== agentSnap.sessionId),
  );
  let multiText = '';
  if (otherActive && !agentSnap.demoActive) {
    const otherSrc = SOURCE_LABELS[otherActive.source] || otherActive.source;
    const otherBadge = (STATUS_COPY[otherActive.status] || STATUS_COPY.unknown).badge;
    multiText =
      agentSnap.sessionCount > 2
        ? `另: ${otherSrc} ${otherBadge} 等${agentSnap.sessionCount - 1}个`
        : `另: ${otherSrc} · ${otherBadge}`;
  } else if (agentSnap.sessionCount > 1) {
    multiText = `共 ${agentSnap.sessionCount} 个会话`;
  }

  if (hasProject || multiText) {
    bubbleFooter.classList.remove('hidden');
    if (hasProject) {
      btnOpenWs.textContent = `打开 ${agentSnap.projectLabel}`;
      btnOpenWs.dataset.sessionId = agentSnap.sessionId || '';
      btnOpenWs.style.display = 'inline';
    } else {
      btnOpenWs.style.display = 'none';
    }
    bubbleExtra.textContent = multiText;
  } else {
    bubbleFooter.classList.add('hidden');
  }
  bubbleEl.classList.remove('hidden');
}

function showGiftCard(manual = false) {
  giftOpenedManually = Boolean(manual);
  giftBody.textContent = config?.giftMessage || DEFAULT_GIFT_MESSAGE;
  giftAttr.textContent = DEFAULT_GIFT_ATTRIBUTION;
  bubbleEl.classList.add('hidden');
  giftCard.classList.remove('hidden');
  triggerOneShotClip('gift', 2200);
}

async function dismissGiftCard() {
  giftOpenedManually = false;
  giftCard.classList.add('hidden');
  if (config && !config.giftSeen) {
    config = await api.markGiftSeen();
  }
  refreshBubbleFromAgentState();
}

function triggerOneShotClip(clipId, durationMs = 2400) {
  if (!clipMetaMap.has(clipId)) return;
  overrideClip = { clipId, durationMs, untilMs: activeClipId === clipId ? Date.now()+durationMs : Infinity };
  ensureClipLoaded(clipId);
  ensureAnimationLoop();
}

// --- Autonomous Companion Behaviors (when idle & activitiesEnabled) ---
function scheduleNextAutonomousActivity() {
  clearTimeout(autonomousTimer);
  const intensity = config?.activityIntensity || 'normal';
  const baseMs = intensity === 'calm' ? 38000 : intensity === 'lively' ? 14000 : 24000;
  const jitter = Math.round(Math.random() * baseMs * 0.6);

  autonomousTimer = setTimeout(() => {
    scheduleNextAutonomousActivity();
    if (!isWindowVisible || !config?.activitiesEnabled || config?.paused || isDragging) return;
    if (overrideClip || agentSnap?.status !== 'idle') return;
    if (!giftCard.classList.contains('hidden')) return;

    const r = Math.random();
    if (r < 0.28) {
      walkDir = -walkDir;
      triggerOneShotClip(walkDir > 0 ? 'walk_R' : 'walk_L', 2600);
    } else if (r < 0.50) {
      triggerOneShotClip('curl', 3600);
    } else if (r < 0.66) {
      triggerOneShotClip('bench_press', 4200);
    } else if (r < 0.80) {
      triggerOneShotClip('sleep', 5500);
    } else if (r < 0.90) {
      triggerOneShotClip('squat', 3400);
    } else {
      triggerOneShotClip('drink', 2200);
    }
  }, baseMs + jitter);
}

// --- Pixel-Accurate Click-Through Hit Testing (D03) ---
function isPointOnOpaquePet(clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) {
    return false;
  }
  const px = Math.floor(((clientX - rect.left) / rect.width) * canvas.width);
  const py = Math.floor(((clientY - rect.top) / rect.height) * canvas.height);
  if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) return false;
  try {
    const alpha = ctx.getImageData(px, py, 1, 1).data[3];
    return alpha > 16;
  } catch {
    return true;
  }
}

function isPointInsideElement(el, x, y) {
  if (!el || el.classList.contains('hidden')) return false;
  const r = el.getBoundingClientRect();
  return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
}

function updateInteractive(clientX, clientY) {
  const hit =
    isDragging ||
    isPointInsideElement(giftCard, clientX, clientY) ||
    isPointInsideElement(bubbleEl, clientX, clientY) ||
    isPointOnOpaquePet(clientX, clientY);
  if (hit !== lastInteractive) {
    lastInteractive = hit;
    api.setInteractive(hit);
  }
}

window.addEventListener('mousemove', (e) => {
  lastPoint = [e.clientX,e.clientY];
  if (isPointerDown) {
    const totalDx = e.screenX - downScreenX;
    const totalDy = e.screenY - downScreenY;
    if (!isDragging && (Math.abs(totalDx) > 4 || Math.abs(totalDy) > 4)) {
      isDragging = true;
      canvas.classList.add('dragging');
      api.setInteractive(true);
    }
    if (isDragging) {
      const stepDx = e.screenX - lastScreenX;
      const stepDy = e.screenY - lastScreenY;
      lastScreenX = e.screenX;
      lastScreenY = e.screenY;
      api.moveWindowBy(stepDx, stepDy);
      return;
    }
  }
  updateInteractive(e.clientX, e.clientY);
});

window.addEventListener('mouseleave', () => {
  lastPoint = null;
  if (!isDragging && lastInteractive) {
    lastInteractive = false;
    api.setInteractive(false);
  }
});

canvas.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;
  if (!isPointOnOpaquePet(e.clientX, e.clientY)) return;
  isPointerDown = true;
  isDragging = false;
  downScreenX = lastScreenX = e.screenX;
  downScreenY = lastScreenY = e.screenY;
});

window.addEventListener('mouseup', (e) => {
  if (!isPointerDown) return;
  const wasDragging = isDragging;
  isPointerDown = false;
  isDragging = false;
  canvas.classList.remove('dragging');

  if (wasDragging) {
    // Persist clamped position after user drag!
    api.setPetPosition(window.screenX, window.screenY);
  } else {
    if (e.detail >= 2) {
      triggerOneShotClip('curl',3400);
      showTransientBubble('哑铃弯举','再来一组！',2200);
      return;
    }
    triggerOneShotClip('pet', 1800);
    let msg = '今天也辛苦了，陪你一起加油！';
    if (config?.easterEggsEnabled && Math.random() < 0.55) {
      msg = OPTIONAL_EASTER_EGGS[Math.floor(Math.random() * OPTIONAL_EASTER_EGGS.length)];
    }
    showTransientBubble(config?.petName || '小橘', msg, 3000);
  }
});

canvas.addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (isPointOnOpaquePet(e.clientX, e.clientY)) {
    api.showContextMenu();
  }
});

btnCloseGift.addEventListener('click', dismissGiftCard);
btnGiftOk.addEventListener('click', dismissGiftCard);

btnOpenWs.addEventListener('click', async () => {
  const sid = btnOpenWs.dataset.sessionId;
  if (!sid) return;
  const res = await api.openWorkspace(sid);
  if (!res?.ok) {
    showTransientBubble('提示', '请先在「设置 → 本地项目目录」登记该工程目录后跳转', 3600);
  }
});

// --- Main -> Renderer Event Subscriptions ---
api.onConfigChanged((nextCfg) => {
  config = nextCfg;
  if (config?.giftSeen && !giftOpenedManually && !giftCard.classList.contains('hidden')) {
    giftCard.classList.add('hidden');
  }
  refreshBubbleFromAgentState();
  ensureAnimationLoop();
  scheduleNextAutonomousActivity();
});

api.onPetState((snap) => {
  const prevStatus = agentSnap?.status;
  if (snap.status !== prevStatus && snap.status !== 'idle') overrideClip = null;
  if (snap.demoActive && !agentSnap?.demoActive) {
    overrideClip = null;
    if (!giftCard.classList.contains('hidden')) dismissGiftCard();
  }
  agentSnap = snap;
  if (snap.status === 'running' && prevStatus !== 'running') {
    clearInterval(workoutSwitchTimer);
    workoutSwitchTimer = setInterval(() => {
      activeRunningWorkoutIdx = (activeRunningWorkoutIdx + 1) % WORKOUT_CLIPS.length;
    }, 18000);
  } else if (snap.status !== 'running') {
    clearInterval(workoutSwitchTimer);
  }
  if (Date.now() >= transientUntil || prevStatus !== snap.status || snap.demoActive)
    refreshBubbleFromAgentState();
  ensureAnimationLoop();
});

api.onGiftTrigger(() => showGiftCard(true));

api.onWorkoutTrigger(({ clipId }) => {
  if (clipId === 'idle') { overrideClip = null; return; }
  const dur = clipId.startsWith('walk_') ? 6300 : clipId === 'sleep' ? 8000 : clipId === 'bench_press' ? 6000 : 4500;
  triggerOneShotClip(clipId, dur);
  const labelMap = {
    curl: '哑铃弯举开始！',
    bench_press: '稳稳卧推一组！',
    squat: '深蹲核心收紧！',
    drink: '吨吨吨补充水分~',
    sleep: '小眯一会儿…',
  };
  if (labelMap[clipId]) {
    showTransientBubble('训练模式', labelMap[clipId], 2800);
  }
});

api.onVisibilityChanged((visible) => {
  isWindowVisible = Boolean(visible);
  if (!isWindowVisible) {
    // Release non-idle atlases immediately when hidden to minimize idle RSS (D07)
    evictUnusedAtlases(new Set(['idle']));
  } else {
    ensureClipLoaded(activeClipId);
  }
  ensureAnimationLoop();
});

// --- Boot ---
async function init() {
  config = await api.getConfig();
  agentSnap = await api.getRuntimeSnapshot();
  await loadManifestAndIdle();
  drawCurrentFrame();
  ensureAnimationLoop();
  scheduleNextAutonomousActivity();
  refreshBubbleFromAgentState();

  // First-run one-time closable New Year greeting (G01!)
  if (config && !config.giftSeen) {
    setTimeout(() => { if (!agentSnap?.demoActive && !config?.giftSeen) showGiftCard(false); }, 650);
  }
}

init();
