/**
 * MuscleCat shared constants, PRD copy, animation clip catalog, and IPC allowlist.
 * Strictly local-only; zero remote URLs, zero personal identifiers.
 */

export const APP_VERSION = '1.2.0';
export const DEFAULT_PET_NAME = '小橘';

export const DEFAULT_GIFT_MESSAGE =
  '送你一只陪你写代码、顺便自己撸铁的小肥猫。新年快乐，2027 一起越来越强！';
export const DEFAULT_GIFT_ATTRIBUTION = '小橘和你一起加油。';

export const OPTIONAL_EASTER_EGGS = Object.freeze([
  '远看大肥猫，近看肥猫大。',
  '禁止哈气。',
  '老板，来份鸡柳。',
  '本猫免费，不消耗 Token。',
]);

export const STATUS_COPY = Object.freeze({
  idle:        { badge: '陪伴中',   text: '今天也辛苦了',   tone: 'neutral' },
  thinking:    { badge: '热身中',   text: '正在热身',       tone: 'active' },
  running:     { badge: '撸铁中',   text: '正在努力',       tone: 'active' },
  waiting:     { badge: '待确认',   text: '等你确认',       tone: 'warn' },
  success:     { badge: '完成了',   text: '训练完成',       tone: 'success' },
  failed:      { badge: '遇阻啦',   text: '需要看看',       tone: 'error' },
  quota_empty: { badge: '空碗了',   text: '额度已用完',     tone: 'warn' },
  cancelled:   { badge: '已取消',   text: '已暂停训练',     tone: 'neutral' },
  unknown:     { badge: '状态未知', text: '暂未收到新信号', tone: 'neutral' },
});

export const SOURCE_LABELS = Object.freeze({
  'deepseek-harness': 'DeepSeek Harness',
  codex: 'Codex',
  'kimi-code': 'Kimi Code',
  'claude-code': 'Claude Code',
  opencode: 'OpenCode',
  fixture: '演示模式',
});

export const WORKOUT_CLIPS = Object.freeze(['curl', 'bench_press', 'squat']);

export const IPC_CHANNELS = Object.freeze({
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
  // Main -> Renderer push channels
  EV_PET_STATE: 'mc:petState',
  EV_SESSIONS_SUMMARY: 'mc:sessionsSummary',
  EV_CONFIG_CHANGED: 'mc:configChanged',
  EV_NOTIFICATION: 'mc:notification',
  EV_GIFT_TRIGGER: 'mc:giftTrigger',
  EV_WORKOUT_TRIGGER: 'mc:workoutTrigger',
  EV_VISIBILITY_CHANGED: 'mc:visibilityChanged',
});
