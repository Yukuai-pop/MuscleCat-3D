/**
 * MuscleCat 3D · 绒毛橘猫 — Electron Main Process
 * Local-first, zero-network, zero-telemetry Windows desktop companion.
 * Supports independent companion mode (no Agent required) and opt-in real AI Agent log watching.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  app,
  BrowserWindow,
  Menu,
  Tray,
  ipcMain,
  screen,
  shell,
  dialog,
  nativeImage,
  Notification,
  powerMonitor,
  session,
} from 'electron';

import {
  IPC_CHANNELS as CH,
  STATUS_COPY,
  SOURCE_LABELS,
  WORKOUT_CLIPS,
} from '../shared/constants.mjs';
import { SettingsStore } from './settings-store.mjs';
import { resolveSafeWorkspacePath } from './workspace-opener.mjs';
import { AdapterManager } from './adapters/adapter-manager.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const APP_ROOT = path.resolve(__dirname, '../..');
const PRELOAD_PATH = path.join(__dirname, 'preload.cjs');
const PET_HTML = path.join(APP_ROOT, 'src', 'renderer', 'index.html');
const SETTINGS_HTML = path.join(APP_ROOT, 'src', 'renderer', 'settings.html');
const ICON_PNG = path.join(APP_ROOT, 'assets', 'icon.png');
const MANIFEST_PATH = path.join(APP_ROOT, 'assets', 'pet', 'manifest.json');

// Compact transparent window base dimensions (not full-screen!)
const BASE_WIN_W = 288;

// Use software compositing for the transparent 2D canvas.
app.disableHardwareAcceleration();
// Co-locate the software compositor with the main process. Renderer sandbox stays on.
app.commandLine.appendSwitch('in-process-gpu');
app.commandLine.appendSwitch('disable-gpu-shader-disk-cache');

// Keep the 3D edition separate from the original gift application.
app.setName('MuscleCat 3D Companion');
app.setPath('userData',path.join(app.getPath('appData'),'MuscleCat-3D-Companion'));
if (process.env.MUSCLECAT_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.MUSCLECAT_USER_DATA));
}

// Single-instance guard
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let store = null;
let adapters = null;
let petWin = null;
let settingsWin = null;
let tray = null;
let isQuitting = false;
let isVisible = true;
let lastDemo = false;
let isInteractive = false;
let assetManifestCache = null;

function loadAssetManifest() {
  if (assetManifestCache) return assetManifestCache;
  try {
    const raw = fs.readFileSync(MANIFEST_PATH, 'utf8');
    assetManifestCache = JSON.parse(raw);
    return assetManifestCache;
  } catch {
    return { schemaVersion: 1, status: 'missing', clips: [], stateToClip: {} };
  }
}

function getWindowDimensions(scale) {
  const s = Math.min(1.5, Math.max(0.7, Number(scale) || 1.0));
  return {
    width: Math.max(BASE_WIN_W, Math.round(208*s)),
    height: Math.round(192*s + 176),
  };
}

/**
 * Clamp window rectangle cleanly onto the nearest active monitor's workArea
 * (supports multi-monitor negative coordinates, taskbar bounds, and unplugged displays — D02/D05/D06).
 */
function clampToDisplays(x, y, width, height) {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  let target = primary;

  if (Number.isFinite(x) && Number.isFinite(y) && displays.length > 0) {
    const cx = x + width * 0.5;
    const cy = y + height * 0.5;
    let bestDist = Infinity;
    for (const d of displays) {
      const wa = d.workArea;
      const dx = cx < wa.x ? wa.x - cx : cx > wa.x + wa.width ? cx - (wa.x + wa.width) : 0;
      const dy = cy < wa.y ? wa.y - cy : cy > wa.y + wa.height ? cy - (wa.y + wa.height) : 0;
      const dist = dx * dx + dy * dy;
      if (dist < bestDist) {
        bestDist = dist;
        target = d;
      }
    }
  }

  const wa = target.workArea;
  const maxX = wa.x + Math.max(0, wa.width - width);
  const maxY = wa.y + Math.max(0, wa.height - height);
  const clampedX = Math.round(Math.min(maxX, Math.max(wa.x, Number.isFinite(x) ? x : maxX - 24)));
  const clampedY = Math.round(Math.min(maxY, Math.max(wa.y, Number.isFinite(y) ? y : maxY - 12)));
  return { x: clampedX, y: clampedY, displayId: target.id };
}

function getDefaultEdgePosition(width, height) {
  const wa = screen.getPrimaryDisplay().workArea;
  return {
    x: Math.round(wa.x + wa.width - width - 28),
    y: Math.round(wa.y + wa.height - height - 8),
    displayId: screen.getPrimaryDisplay().id,
  };
}

function broadcast(channel, payload) {
  for (const w of [petWin, settingsWin]) {
    if (w && !w.isDestroyed() && w.webContents) {
      w.webContents.send(channel, payload);
    }
  }
}

function applyPetWindowSettings(cfg) {
  if (!petWin || petWin.isDestroyed()) return;
  const { width, height } = getWindowDimensions(cfg.scale);
  const [curX, curY] = petWin.getPosition();
  const [curW, curH] = petWin.getSize();
  // Anchor bottom-center pivot when resizing so cat stays planted on taskbar/desk!
  const nextX = curX + Math.round((curW - width) * 0.5);
  const nextY = curY + (curH - height);
  const clamped = clampToDisplays(nextX, nextY, width, height);

  petWin.setAlwaysOnTop(Boolean(cfg.alwaysOnTop), 'screen-saver');
  if (curW !== width || curH !== height) {
    petWin.setBounds({ x: clamped.x, y: clamped.y, width, height });
  }

}

function createPetWindow() {
  const cfg = store.get();
  const { width, height } = getWindowDimensions(cfg.scale);
  const initialPos = cfg.position
    ? clampToDisplays(cfg.position.x, cfg.position.y, width, height)
    : getDefaultEdgePosition(width, height);

  petWin = new BrowserWindow({
    x: initialPos.x,
    y: initialPos.y,
    width,
    height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: Boolean(cfg.alwaysOnTop),
    show: false,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: true,
    },
  });

  // Start click-through on transparent pixels; renderer toggles interactive ONLY over opaque cat/bubble!
  petWin.setIgnoreMouseEvents(true, { forward: true });
  petWin.setAlwaysOnTop(Boolean(cfg.alwaysOnTop), 'screen-saver');
  petWin.loadFile(PET_HTML);

  petWin.once('ready-to-show', () => {
    if (!petWin || petWin.isDestroyed()) return;
    petWin.showInactive();
    isVisible = true;
    petWin.webContents.send(CH.EV_VISIBILITY_CHANGED, true);
    petWin.webContents.send(CH.EV_CONFIG_CHANGED, store.get());
    petWin.webContents.send(CH.EV_PET_STATE, adapters.getSnapshot());
  });

  petWin.on('hide', () => {
    isVisible = false;
    if (petWin && !petWin.isDestroyed()) {
      petWin.webContents.send(CH.EV_VISIBILITY_CHANGED, false);
    }
  });

  petWin.on('show', () => {
    isVisible = true;
    if (petWin && !petWin.isDestroyed()) {
      petWin.webContents.send(CH.EV_VISIBILITY_CHANGED, true);
    }
  });

  petWin.on('closed', () => {
    petWin = null;
  });
}

function openSettingsWindow() {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }

  settingsWin = new BrowserWindow({
    width: 600,
    height: 680,
    minWidth: 520,
    minHeight: 560,
    title: 'MuscleCat 3D · 绒毛橘猫 — 设置',
    icon: fs.existsSync(ICON_PNG) ? ICON_PNG : undefined,
    autoHideMenuBar: true,
    backgroundColor: '#F5EFE3',
    show: false,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  settingsWin.loadFile(SETTINGS_HTML);
  settingsWin.once('ready-to-show', () => {
    if (settingsWin && !settingsWin.isDestroyed()) {
      settingsWin.show();
    }
  });
  settingsWin.on('closed', () => {
    settingsWin = null;
  });
}

function togglePetVisibility() {
  if (!petWin || petWin.isDestroyed()) {
    createPetWindow();
    return;
  }
  if (petWin.isVisible()) {
    petWin.hide();
  } else {
    const cfg = store.get();
    const { width, height } = getWindowDimensions(cfg.scale);
    const [x, y] = petWin.getPosition();
    const clamped = clampToDisplays(x, y, width, height);
    petWin.setPosition(clamped.x, clamped.y);
    petWin.show();
  }
  rebuildTrayMenu();
}

function buildContextMenuTemplate() {
  const cfg = store.get();
  const snap = adapters.getSnapshot();
  const scales = [
    { label: '小号 (75%)', val: 0.75 },
    { label: '标准 (100%)', val: 1.0 },
    { label: '偏大 (125%)', val: 1.25 },
    { label: '超大 (150%)', val: 1.5 },
  ];

  return [
    { label: `${cfg.petName} · MuscleCat`, enabled: false },
    { type: 'separator' },
    {
      label: '自由活动', type: 'checkbox', checked: cfg.activitiesEnabled,
      click: () => { updateConfig({activitiesEnabled: !cfg.activitiesEnabled}); triggerWorkout('idle'); },
    },
    { label: '原地休息', click: () => {updateConfig({activitiesEnabled:false});triggerWorkout('idle');} },
    { label: '向左散步', enabled: !cfg.paused, click: () => triggerWorkout('walk_L') },
    { label: '向右散步', enabled: !cfg.paused, click: () => triggerWorkout('walk_R') },
    {
      label: '训练与休息', enabled: !cfg.paused,
      submenu: [
        { label: '哑铃弯举 (Curl)', click: () => triggerWorkout('curl') },
        { label: '杠铃卧推 (Bench Press)', click: () => triggerWorkout('bench_press') },
        { label: '杠铃深蹲 (Squat)', click: () => triggerWorkout('squat') },
        { label: '补充水分 (Drink)', click: () => triggerWorkout('drink') },
        { label: '打个小盹 (Sleep)', click: () => triggerWorkout('sleep') },
      ],
    },
    {
      enabled: !cfg.paused, label: snap.demoActive ? '停止演示模式' : '播放状态演示 (Demo)',
      click: () => {
        if (snap.demoActive) adapters.stopDemo();
        else adapters.startDemo();
        rebuildTrayMenu();
      },
    },
    { type: 'separator' },
    {
      label: '窗口置顶',
      type: 'checkbox',
      checked: Boolean(cfg.alwaysOnTop),
      click: () => updateConfig({ alwaysOnTop: !cfg.alwaysOnTop }),
    },
    {
      label: '显示状态气泡',
      type: 'checkbox',
      checked: Boolean(cfg.showBubbles),
      click: () => updateConfig({ showBubbles: !cfg.showBubbles }),
    },
    {
      label: '静音提醒',
      type: 'checkbox',
      checked: Boolean(cfg.muted),
      click: () => updateConfig({ muted: !cfg.muted }),
    },
    {
      label: cfg.paused ? '恢复活动与监听' : '暂停活动与监听',
      type: 'checkbox',
      checked: Boolean(cfg.paused),
      click: () => updateConfig({ paused: !cfg.paused }),
    },
    {
      label: '缩放尺寸',
      submenu: scales.map((s) => ({
        label: s.label,
        type: 'radio',
        checked: Math.abs(cfg.scale - s.val) < 0.04,
        click: () => updateConfig({ scale: s.val }),
      })),
    },
    { type: 'separator' },
    {
      label: isVisible ? '隐藏小猫' : '显示小猫',
      click: () => togglePetVisibility(),
    },
    {
      label: '重置到屏幕角落',
      click: () => resetPetPosition(),
    },
    {
      label: '查看新年祝福',
      click: () => replayGift(),
    },
    {
      label: '设置...',
      click: () => openSettingsWindow(),
    },
    { type: 'separator' },
    {
      label: '退出 MuscleCat',
      click: () => cleanQuit(),
    },
  ];
}

function rebuildTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  tray.setContextMenu(Menu.buildFromTemplate(buildContextMenuTemplate()));
}

function createTray() {
  let icon = nativeImage.createEmpty();
  if (fs.existsSync(ICON_PNG)) {
    icon = nativeImage.createFromPath(ICON_PNG).resize({ width: 16, height: 16 });
  }
  tray = new Tray(icon);
  tray.setToolTip('MuscleCat 3D · 绒毛橘猫');
  tray.on('double-click', () => togglePetVisibility());
  rebuildTrayMenu();
}

function updateConfig(patch) {
  if (Object.hasOwn(patch || {}, 'launchAtLogin') && app.isPackaged && !process.env.MUSCLECAT_USER_DATA) {
    app.setLoginItemSettings({ openAtLogin: patch.launchAtLogin === true });
    patch.launchAtLogin = app.getLoginItemSettings().openAtLogin;
  }
  const next = store.update(patch);
  applyPetWindowSettings(next);
  adapters.applySettings(next);
  broadcast(CH.EV_CONFIG_CHANGED, next);
  rebuildTrayMenu();
  return next;
}

function resetPetPosition() {
  const cfg = store.get();
  const { width, height } = getWindowDimensions(cfg.scale);
  const pos = getDefaultEdgePosition(width, height);
  if (petWin && !petWin.isDestroyed()) {
    petWin.setBounds({ x: pos.x, y: pos.y, width, height });
    if (!petWin.isVisible()) petWin.show();
  }
  return updateConfig({ position: pos });
}

function replayGift() {
  if (petWin && !petWin.isDestroyed()) {
    if (!petWin.isVisible()) petWin.show();
    petWin.webContents.send(CH.EV_GIFT_TRIGGER, { replay: true });
  }
}

function triggerWorkout(clipId) {
  const allowed = new Set([...WORKOUT_CLIPS, 'walk_L','walk_R', 'drink', 'sleep', 'pet', 'gift', 'idle']);
  const safeClip = allowed.has(clipId) ? clipId : 'curl';
  if (petWin && !petWin.isDestroyed()) {
    if (!petWin.isVisible()) petWin.show();
    petWin.webContents.send(CH.EV_WORKOUT_TRIGGER, { clipId: safeClip });
  }
}

function showSystemNotification(info) {
  const cfg = store.get();
  if (cfg.muted || !Notification.isSupported()) return;
  const copy = STATUS_COPY[info.status] || STATUS_COPY.idle;
  const srcName = SOURCE_LABELS[info.source] || 'AI Agent';
  const proj = info.projectLabel ? ` · ${info.projectLabel}` : '';
  const n = new Notification({
    title: `${cfg.petName} — ${copy.text}`,
    body: `${srcName}${proj} (${copy.badge})`,
    silent: false,
    icon: fs.existsSync(ICON_PNG) ? ICON_PNG : undefined,
  });
  n.show();
}

function registerIpc() {
  ipcMain.handle(CH.GET_CONFIG, () => store.get());
  ipcMain.handle(CH.SET_CONFIG, (_ev, patch) => updateConfig(patch));
  ipcMain.handle(CH.GET_ASSET_MANIFEST, () => loadAssetManifest());
  ipcMain.handle(CH.GET_RUNTIME_SNAPSHOT, () => adapters.getSnapshot());

  ipcMain.handle(CH.SET_PET_POSITION, (_ev, pos) => {
    if (!petWin || petWin.isDestroyed()) return null;
    const cfg = store.get();
    const { width, height } = getWindowDimensions(cfg.scale);
    const clamped = clampToDisplays(pos?.x, pos?.y, width, height);
    petWin.setBounds({ x: clamped.x, y: clamped.y, width, height });
    return updateConfig({ position: clamped });
  });

  ipcMain.on(CH.MOVE_WINDOW_BY, (_ev, delta) => {
    if (!petWin || petWin.isDestroyed()) return;
    const dx = Number(delta?.dx) || 0;
    const dy = Number(delta?.dy) || 0;
    if (dx === 0 && dy === 0) return;
    const [cx, cy] = petWin.getPosition();
    const [w, h] = petWin.getSize();
    const clamped = clampToDisplays(cx + dx, cy + dy, w, h);
    if (delta?.walking && clamped.x === cx) {
      petWin.webContents.send(CH.EV_WORKOUT_TRIGGER,{clipId:'idle'});
      return;
    }
    petWin.setBounds({ x: clamped.x, y: clamped.y, width: w, height: h });
  });

  ipcMain.on(CH.SET_INTERACTIVE, (_ev, interactive) => {
    if (!petWin || petWin.isDestroyed()) return;
    const want = Boolean(interactive);
    if (want === isInteractive) return;
    isInteractive = want;
    if (want) {
      petWin.setIgnoreMouseEvents(false);
    } else {
      petWin.setIgnoreMouseEvents(true, { forward: true });
    }
  });

  ipcMain.handle(CH.TOGGLE_ALWAYS_ON_TOP, () => {
    const cfg = store.get();
    return updateConfig({ alwaysOnTop: !cfg.alwaysOnTop });
  });

  ipcMain.handle(CH.SET_PAUSED, (_ev, paused) => updateConfig({ paused: Boolean(paused) }));
  ipcMain.handle(CH.REPLAY_GIFT, () => {
    replayGift();
    return { ok: true };
  });
  ipcMain.handle(CH.MARK_GIFT_SEEN, () => updateConfig({ giftSeen: true }));
  ipcMain.handle(CH.OPEN_SETTINGS, () => {
    openSettingsWindow();
    return { ok: true };
  });
  ipcMain.handle(CH.RESET_POSITION, () => resetPetPosition());

  ipcMain.on(CH.SHOW_CONTEXT_MENU, () => {
    if (!petWin || petWin.isDestroyed()) return;
    const menu = Menu.buildFromTemplate(buildContextMenuTemplate());
    menu.popup({ window: petWin });
  });

  ipcMain.handle(CH.TRIGGER_DEMO, () => {
    adapters.startDemo();
    rebuildTrayMenu();
    return { ok: true };
  });

  ipcMain.handle(CH.STOP_DEMO, () => {
    adapters.stopDemo();
    rebuildTrayMenu();
    return { ok: true };
  });

  ipcMain.handle(CH.TRIGGER_WORKOUT, (_ev, clipId) => {
    triggerWorkout(clipId);
    return { ok: true };
  });

  ipcMain.handle(CH.PICK_DIRECTORY, async (_ev, title) => {
    const res = await dialog.showOpenDialog(settingsWin ?? petWin ?? undefined, {
      title: String(title || '选择本地目录').slice(0, 64),
      properties: ['openDirectory'],
    });
    if (res.canceled || !res.filePaths.length) return { canceled: true, path: null };
    return { canceled: false, path: res.filePaths[0] };
  });

  // Safe workspace jump: ONLY resolves active session's projectLabel against user-registered local workspaces!
  ipcMain.handle(CH.OPEN_WORKSPACE, async (_ev, sessionId) => {
    const snap = adapters.getSnapshot();
    if (snap.demoActive) return {ok:false};
    const targetSession =
      snap.sessions?.find((s) => s.sessionId === sessionId) ??
      (snap.sessionId === sessionId ? snap : null);
    if (!targetSession || !targetSession.projectLabel) {
      return { ok: false, reason: 'session-or-project-unknown' };
    }
    const cfg = store.get();
    const resolved = resolveSafeWorkspacePath(targetSession.projectLabel, cfg.registeredWorkspaces);
    if (!resolved.ok) {
      return resolved;
    }
    const errMsg = await shell.openPath(resolved.path);
    return errMsg ? { ok: false, reason: 'open-failed' } : { ok: true, label: resolved.label };
  });

  ipcMain.handle(CH.REQUEST_QUIT, () => {
    cleanQuit();
    return { ok: true };
  });
}

function cleanQuit() {
  if (isQuitting) return;
  isQuitting = true;
  try {
    if (adapters) adapters.dispose();
  } catch {
    // ignore
  }
  try {
    if (tray && !tray.isDestroyed()) tray.destroy();
  } catch {
    // ignore
  }
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.destroy();
  if (petWin && !petWin.isDestroyed()) petWin.destroy();
  app.quit();
}

function handleDisplayOrResume() {
  if (!petWin || petWin.isDestroyed()) return;
  const cfg = store.get();
  const { width, height } = getWindowDimensions(cfg.scale);
  const [x, y] = petWin.getPosition();
  const clamped = clampToDisplays(x, y, width, height);
  petWin.setBounds({ x: clamped.x, y: clamped.y, width, height });
}

app.on('web-contents-created', (_, contents) => {
  contents.setWindowOpenHandler(() => ({action:'deny'}));
  contents.on('will-navigate', event => event.preventDefault());
});
app.whenReady().then(() => {
  // Hard zero-network guarantee: block any outbound remote request from renderer/Electron session!
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const url = details.url || '';
    if (url.startsWith('file://') || url.startsWith('devtools://') || url.startsWith('data:')) {
      callback({ cancel: false });
    } else {
      callback({ cancel: true });
    }
  });

  store = new SettingsStore(app.getPath('userData'));
  const cfg = store.load();

  adapters = new AdapterManager({ pollIntervalMs: 1000 });
  adapters.on('snapshot', (snap) => {
    if (tray && !tray.isDestroyed() && lastDemo !== snap.demoActive) {
      lastDemo = snap.demoActive;
      rebuildTrayMenu();
    }
    broadcast(CH.EV_PET_STATE, snap);
    broadcast(CH.EV_SESSIONS_SUMMARY, snap.sessions || []);
  });
  adapters.on('notify', (info) => {
    if (info.status === 'success' && info.mode === 'live') {
      const cur = store.get();
      const next = store.update({workoutCount: (cur.workoutCount || 0)+1});
      settingsWin?.webContents.send(CH.EV_CONFIG_CHANGED,next);
    }
    broadcast(CH.EV_NOTIFICATION, info);
    showSystemNotification(info);
  });
  adapters.applySettings(cfg);

  registerIpc();
  createPetWindow();
  createTray();

  screen.on('display-added', handleDisplayOrResume);
  screen.on('display-removed', handleDisplayOrResume);
  screen.on('display-metrics-changed', handleDisplayOrResume);
  powerMonitor.on('resume', handleDisplayOrResume);

  app.on('second-instance', () => {
    if (petWin && !petWin.isDestroyed()) {
      if (!petWin.isVisible()) petWin.show();
      petWin.focus();
    }
  });
});

app.on('before-quit', () => {
  isQuitting = true;
  if (adapters) adapters.dispose();
});

app.on('window-all-closed', () => {
  if (isQuitting) app.quit();
});
