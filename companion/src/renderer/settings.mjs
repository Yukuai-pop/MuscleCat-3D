/**
 * MuscleCat Settings Window Controller
 */

const api = window.musclecat;

const AGENT_META = [
  { key: 'deepseek-harness', name: 'DeepSeek Harness', tag: '本地日志', placeholder: '默认: ~/.dsh/sessions' },
  { key: 'codex',            name: 'Codex',            tag: '本地日志', placeholder: '默认: ~/.codex/sessions' },
  { key: 'kimi-code',        name: 'Kimi Code',        tag: '本地日志', placeholder: '默认: ~/.kimi-code/sessions' },
  { key: 'claude-code',      name: 'Claude Code',      tag: '本地日志', placeholder: '默认: ~/.claude/projects' },
  { key: 'opencode',         name: 'OpenCode',         tag: '本地日志', placeholder: '默认: ~/.local/share/opencode/log' },
];

const el = {
  workoutBadge: document.getElementById('workout-badge'),
  petName: document.getElementById('pet-name'),
  scaleRange: document.getElementById('scale-range'),
  scaleVal: document.getElementById('scale-val'),
  intensity: document.getElementById('intensity-select'),
  chkTop: document.getElementById('chk-top'),
  chkBubbles: document.getElementById('chk-bubbles'),
  chkActivities: document.getElementById('chk-activities'),
  chkMuted: document.getElementById('chk-muted'),
  chkPaused: document.getElementById('chk-paused'),
  chkEggs: document.getElementById('chk-eggs'),
  chkAutostart: document.getElementById('chk-autostart'),
  agentsList: document.getElementById('agents-list'),
  livePill: document.getElementById('live-status-pill'),
  btnDemo: document.getElementById('btn-demo'),
  btnStopDemo: document.getElementById('btn-stop-demo'),
  wsList: document.getElementById('ws-list'),
  wsLabel: document.getElementById('ws-label'),
  btnAddWs: document.getElementById('btn-add-ws'),
  giftMessage: document.getElementById('gift-message'),
  btnResetPos: document.getElementById('btn-reset-pos'),
  btnReplayGift: document.getElementById('btn-replay-gift'),
  btnQuit: document.getElementById('btn-quit'),
  saveHint: document.getElementById('save-hint'),
};

let cfg = null;
let snap = null;

function flashSaved(msg = '已保存到本机配置') {
  el.saveHint.textContent = msg;
}

async function patchConfig(patch) {
  cfg = await api.setConfig(patch);
  renderAll();
  flashSaved();
}

function renderAgents() {
  el.agentsList.innerHTML = '';
  for (const a of AGENT_META) {
    const enabled = Boolean(cfg?.agents?.[a.key]);
    const customDir = cfg?.logDirectories?.[a.key] || '';

    const wrap = document.createElement('div');
    wrap.className = 'agent-item';

    const top = document.createElement('div');
    top.className = 'agent-top';

    const label = document.createElement('label');
    label.className = 'agent-title';
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = enabled;
    chk.addEventListener('change', () => {
      patchConfig({ agents: { [a.key]: chk.checked } });
    });
    const spanName = document.createElement('span');
    spanName.textContent = a.name;
    label.append(chk, spanName);

    const tag = document.createElement('span');
    tag.className = 'agent-tag';
    tag.textContent = a.tag;
    top.append(label, tag);

    const dirRow = document.createElement('div');
    dirRow.className = 'agent-dir-row';
    const input = document.createElement('input');
    input.type = 'text';
    input.value = customDir;
    input.placeholder = a.placeholder;
    input.addEventListener('change', () => {
      patchConfig({ logDirectories: { [a.key]: input.value.trim() } });
    });

    const pickBtn = document.createElement('button');
    pickBtn.type = 'button';
    pickBtn.className = 'btn-secondary btn-mini';
    pickBtn.textContent = '选择目录';
    pickBtn.addEventListener('click', async () => {
      const res = await api.pickDirectory(`选择 ${a.name} 本地日志目录`);
      if (!res.canceled && res.path) {
        patchConfig({ logDirectories: { [a.key]: res.path } });
      }
    });

    dirRow.append(input, pickBtn);
    wrap.append(top, dirRow);
    el.agentsList.append(wrap);
  }
}

function renderWorkspaces() {
  el.wsList.innerHTML = '';
  const list = cfg?.registeredWorkspaces || [];
  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'hint';
    empty.textContent = '尚未登记任何本地项目目录（不影响独立陪伴与状态提醒）。';
    el.wsList.append(empty);
    return;
  }
  list.forEach((ws, idx) => {
    const row = document.createElement('div');
    row.className = 'ws-row';
    const info = document.createElement('div');
    const strong = document.createElement('strong');
    strong.textContent = ws.label;
    const p = document.createElement('div');
    p.className = 'ws-path';
    p.textContent = ws.path;
    info.append(strong, p);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn-secondary btn-mini';
    del.textContent = '移除';
    del.addEventListener('click', () => {
      const next = list.filter((_, i) => i !== idx);
      patchConfig({ registeredWorkspaces: next });
    });
    row.append(info, del);
    el.wsList.append(row);
  });
}

function renderStatusPill() {
  el.btnDemo.disabled = Boolean(cfg?.paused);
  if (snap?.demoActive) {
    el.livePill.textContent = '演示模式 (模拟)';
    el.livePill.className = 'pill-neutral pill-demo';
    el.btnDemo.classList.add('hidden');
    el.btnStopDemo.classList.remove('hidden');
    return;
  }
  el.btnDemo.classList.remove('hidden');
  el.btnStopDemo.classList.add('hidden');
  const activeCount = snap?.activeAdapters?.length || 0;
  if (cfg?.paused) {
    el.livePill.textContent = '已暂停';
    el.livePill.className = 'pill-neutral';
  } else if (activeCount > 0) {
    el.livePill.textContent = activeCount === 1 && snap.activeAdapters.includes('codex')
      ? (snap.source === 'codex' && snap.status !== 'idle' ? 'Codex · 已接收事件' : 'Codex · 等待新事件')
      : `本地监听中 (${activeCount})`;
    el.livePill.className = 'pill-neutral pill-live';
  } else {
    el.livePill.textContent = '独立陪伴模式';
    el.livePill.className = 'pill-neutral';
  }
}

function renderAll() {
  if (!cfg) return;
  el.workoutBadge.textContent = `任务完成 ${cfg.workoutCount || 0} 次`;
  if (document.activeElement !== el.petName) el.petName.value = cfg.petName || '小橘';
  el.scaleRange.value = String(cfg.scale ?? 1.0);
  el.scaleVal.textContent = `${Math.round((cfg.scale ?? 1.0) * 100)}%`;
  el.intensity.value = cfg.activityIntensity || 'normal';
  el.chkTop.checked = Boolean(cfg.alwaysOnTop);
  el.chkBubbles.checked = Boolean(cfg.showBubbles);
  el.chkActivities.checked = Boolean(cfg.activitiesEnabled);
  el.chkMuted.checked = Boolean(cfg.muted);
  el.chkPaused.checked = Boolean(cfg.paused);
  el.chkEggs.checked = Boolean(cfg.easterEggsEnabled);
  el.chkAutostart.checked = Boolean(cfg.launchAtLogin);
  if (document.activeElement !== el.giftMessage) el.giftMessage.value = cfg.giftMessage || '';
  renderAgents();
  renderWorkspaces();
  renderStatusPill();
}

// Event bindings
el.petName.addEventListener('change', () => patchConfig({ petName: el.petName.value }));
el.scaleRange.addEventListener('input', () => {
  el.scaleVal.textContent = `${Math.round(Number(el.scaleRange.value) * 100)}%`;
});
el.scaleRange.addEventListener('change', () => patchConfig({ scale: Number(el.scaleRange.value) }));
el.intensity.addEventListener('change', () => patchConfig({ activityIntensity: el.intensity.value }));
el.chkTop.addEventListener('change', () => patchConfig({ alwaysOnTop: el.chkTop.checked }));
el.chkBubbles.addEventListener('change', () => patchConfig({ showBubbles: el.chkBubbles.checked }));
el.chkActivities.addEventListener('change', () => patchConfig({ activitiesEnabled: el.chkActivities.checked }));
el.chkMuted.addEventListener('change', () => patchConfig({ muted: el.chkMuted.checked }));
el.chkPaused.addEventListener('change', () => patchConfig({ paused: el.chkPaused.checked }));
el.chkEggs.addEventListener('change', () => patchConfig({ easterEggsEnabled: el.chkEggs.checked }));
el.chkAutostart.addEventListener('change', () => patchConfig({ launchAtLogin: el.chkAutostart.checked }));
el.giftMessage.addEventListener('change', () => patchConfig({ giftMessage: el.giftMessage.value }));

el.btnResetPos.addEventListener('click', () => api.resetPosition());
el.btnReplayGift.addEventListener('click', () => api.replayGift());
el.btnDemo.addEventListener('click', () => api.triggerDemo());
el.btnStopDemo.addEventListener('click', () => api.stopDemo());
el.btnQuit.addEventListener('click', () => api.requestQuit());

el.btnAddWs.addEventListener('click', async () => {
  const res = await api.pickDirectory('选择要登记的本地项目文件夹');
  if (res.canceled || !res.path) return;
  const fallbackName = res.path.split(/[\/\\]+/).filter(Boolean).pop() || 'Project';
  const label = el.wsLabel.value.trim() || fallbackName;
  const list = [...(cfg.registeredWorkspaces || []), { label, path: res.path }];
  el.wsLabel.value = '';
  await patchConfig({ registeredWorkspaces: list });
});

api.onConfigChanged((next) => {
  cfg = next;
  renderAll();
});

api.onPetState((nextSnap) => {
  snap = nextSnap;
  renderStatusPill();
});

async function boot() {
  cfg = await api.getConfig();
  snap = await api.getRuntimeSnapshot();
  renderAll();
}

boot();
