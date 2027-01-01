/**
 * Synthetic Demo Mode player — strictly isolated from Live Agent state (I08).
 * Every event uses mode='demo', source='fixture', evidence='fixture'.
 * Never reads any real user directory or log file.
 */

export const DEMO_SCENARIO = Object.freeze([
  { delayMs: 0,     status: 'thinking',    projectLabel: 'Demo-Gym',  clipHint: 'thinking',    taskHint: '正在思考分析方案' },
  { delayMs: 2800,  status: 'running',     projectLabel: 'Demo-Gym',  clipHint: 'curl',        taskHint: '正在修改代码文件' },
  { delayMs: 6500,  status: 'running',     projectLabel: 'Demo-Gym',  clipHint: 'bench_press', taskHint: '正在执行终端命令' },
  { delayMs: 10500, status: 'waiting',     projectLabel: 'Demo-Gym',  clipHint: 'waiting',     taskHint: '等待你审批终端命令' },
  { delayMs: 14000, status: 'success',     projectLabel: 'Demo-Gym',  clipHint: 'success',     taskHint: '本轮任务已完成' },
  { delayMs: 17500, status: 'failed',      projectLabel: 'Demo-Gym',  clipHint: 'failed',      taskHint: '执行遇阻，需要看看' },
  { delayMs: 21000, status: 'quota_empty', projectLabel: 'Demo-Gym',  clipHint: 'quota_empty', taskHint: '额度已用完，空碗啦' },
  { delayMs: 25000, status: 'idle',        projectLabel: 'Demo-Gym',  clipHint: 'idle',        taskHint: '今天也辛苦了' },
]);

export function makeDemoEvent(step, idx, nowMs = Date.now()) {
  return {
    source: 'fixture',
    sessionId: 'demo_workout_01',
    status: step.status,
    timestampMs: Math.round(nowMs),
    eventId: `demo-${idx}-${Math.round(nowMs)}`,
    evidence: 'fixture',
    mode: 'demo',
    projectLabel: step.projectLabel,
  };
}
