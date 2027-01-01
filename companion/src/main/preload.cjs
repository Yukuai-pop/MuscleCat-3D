/**
 * Strict Electron Preload Bridge (CommonJS).
 * contextIsolation: true, nodeIntegration: false, sandbox: true.
 * Exposes ONLY allowlisted IPC actions — ZERO raw fs/shell/child_process access!
 */

const { contextBridge, ipcRenderer } = require('electron');

const CH = {
  GET_CONFIG: 'mc:getConfig',
  SET_CONFIG: 'mc:setConfig',
  SET_PET_POSITION: 'mc:setPetPosition',
  MOVE_WINDOW_BY: 'mc:moveWindowBy',
  SET_INTERACTIVE: 'mc:setInteractive',
  TOGGLE_ALWAYS_ON_TOP: 'mc:toggleAlwaysOnTop',
  SET_PAUSED: 'mc:setPaused',
  OPEN_WORKSPACE: 'mc:openWorkspace',
  REQUEST_QUIT: 'mc:requestQuit',
  REPLAY_GIFT: 'mc:replayGift',
  MARK_GIFT_SEEN: 'mc:markGiftSeen',
  OPEN_SETTINGS: 'mc:openSettings',
  SHOW_CONTEXT_MENU: 'mc:showContextMenu',
  TRIGGER_DEMO: 'mc:triggerDemo',
  STOP_DEMO: 'mc:stopDemo',
  TRIGGER_WORKOUT: 'mc:triggerWorkout',
  PICK_DIRECTORY: 'mc:pickDirectory',
  GET_ASSET_MANIFEST: 'mc:getAssetManifest',
  GET_RUNTIME_SNAPSHOT: 'mc:getRuntimeSnapshot',
  RESET_POSITION: 'mc:resetPosition',
  EV_PET_STATE: 'mc:petState',
  EV_SESSIONS_SUMMARY: 'mc:sessionsSummary',
  EV_CONFIG_CHANGED: 'mc:configChanged',
  EV_NOTIFICATION: 'mc:notification',
  EV_GIFT_TRIGGER: 'mc:giftTrigger',
  EV_WORKOUT_TRIGGER: 'mc:workoutTrigger',
  EV_VISIBILITY_CHANGED: 'mc:visibilityChanged',
};

function subscribe(channel, handler) {
  if (typeof handler !== 'function') return () => {};
  const wrapped = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

contextBridge.exposeInMainWorld('musclecat', Object.freeze({
  // Invokers (Renderer -> Main)
  getConfig: () => ipcRenderer.invoke(CH.GET_CONFIG),
  setConfig: (patch) => ipcRenderer.invoke(CH.SET_CONFIG, patch),
  setPetPosition: (x, y) => ipcRenderer.invoke(CH.SET_PET_POSITION, { x, y }),
  moveWindowBy: (dx, dy, walking=false) => ipcRenderer.send(CH.MOVE_WINDOW_BY, { dx, dy, walking }),
  setInteractive: (interactive) => ipcRenderer.send(CH.SET_INTERACTIVE, Boolean(interactive)),
  toggleAlwaysOnTop: () => ipcRenderer.invoke(CH.TOGGLE_ALWAYS_ON_TOP),
  setPaused: (paused) => ipcRenderer.invoke(CH.SET_PAUSED, Boolean(paused)),
  openWorkspace: (sessionId) => ipcRenderer.invoke(CH.OPEN_WORKSPACE, String(sessionId ?? '')),
  requestQuit: () => ipcRenderer.invoke(CH.REQUEST_QUIT),
  replayGift: () => ipcRenderer.invoke(CH.REPLAY_GIFT),
  markGiftSeen: () => ipcRenderer.invoke(CH.MARK_GIFT_SEEN),
  openSettings: () => ipcRenderer.invoke(CH.OPEN_SETTINGS),
  showContextMenu: () => ipcRenderer.send(CH.SHOW_CONTEXT_MENU),
  triggerDemo: () => ipcRenderer.invoke(CH.TRIGGER_DEMO),
  stopDemo: () => ipcRenderer.invoke(CH.STOP_DEMO),
  triggerWorkout: (clipId) => ipcRenderer.invoke(CH.TRIGGER_WORKOUT, String(clipId ?? 'curl')),
  pickDirectory: (title) => ipcRenderer.invoke(CH.PICK_DIRECTORY, String(title ?? '选择目录')),
  getAssetManifest: () => ipcRenderer.invoke(CH.GET_ASSET_MANIFEST),
  getRuntimeSnapshot: () => ipcRenderer.invoke(CH.GET_RUNTIME_SNAPSHOT),
  resetPosition: () => ipcRenderer.invoke(CH.RESET_POSITION),

  // Subscriptions (Main -> Renderer)
  onPetState: (cb) => subscribe(CH.EV_PET_STATE, cb),
  onSessionsSummary: (cb) => subscribe(CH.EV_SESSIONS_SUMMARY, cb),
  onConfigChanged: (cb) => subscribe(CH.EV_CONFIG_CHANGED, cb),
  onNotification: (cb) => subscribe(CH.EV_NOTIFICATION, cb),
  onGiftTrigger: (cb) => subscribe(CH.EV_GIFT_TRIGGER, cb),
  onWorkoutTrigger: (cb) => subscribe(CH.EV_WORKOUT_TRIGGER, cb),
  onVisibilityChanged: (cb) => subscribe(CH.EV_VISIBILITY_CHANGED, cb),
}));
