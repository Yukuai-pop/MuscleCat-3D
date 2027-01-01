/**
 * Privacy-safe closed-allowlist task phase classifier for desktop status bubbles.
 * Maps ONLY structured event/tool names to short fixed Chinese phrases.
 * NEVER copies raw user prompts, LLM replies, command arguments, secrets, or file paths!
 */

export const SAFE_TASK_HINTS = Object.freeze({
  EXEC_CMD: '正在执行终端命令',
  EDIT_CODE: '正在修改代码文件',
  READ_CODE: '正在阅读检索代码',
  RUN_TEST: '正在运行测试检查',
  WEB_SEARCH: '正在查阅参考资料',
  MCP_TOOL: '正在调用扩展工具',
  GENERIC_TOOL: '正在执行工具操作',
  THINK_PLAN: '正在思考分析方案',
  TASK_START: '已接手任务，准备处理',
  WAIT_EXEC: '等待你审批终端命令',
  WAIT_PATCH: '等待你审批代码修改',
  WAIT_INPUT: '等待你的确认或输入',
  DONE_OK: '本轮任务已完成',
  FAILED: '执行遇阻，需要看看',
  QUOTA_EMPTY: '额度已用完，空碗啦',
  CANCELLED: '当前任务已取消',
  UNKNOWN: '暂未收到新事件，状态未知',
  IDLE: '今天也辛苦了',
});

const VALID_HINT_SET = new Set(Object.values(SAFE_TASK_HINTS));

/**
 * Classify a structured tool name + event type + normalized status into a fixed safe Chinese task summary.
 * Returns strictly a member of SAFE_TASK_HINTS (never returns untrusted raw text).
 */
export function classifySafeTaskHint({ status, rawType = '', toolName = '' } = {}) {
  const rt = String(rawType || '').toLowerCase();
  const tn = String(toolName || '').toLowerCase();
  const combined = `${rt} ${tn}`;

  if (status === 'quota_empty') return SAFE_TASK_HINTS.QUOTA_EMPTY;
  if (status === 'failed') return SAFE_TASK_HINTS.FAILED;
  if (status === 'cancelled') return SAFE_TASK_HINTS.CANCELLED;
  if (status === 'success') return SAFE_TASK_HINTS.DONE_OK;
  if (status === 'unknown') return SAFE_TASK_HINTS.UNKNOWN;
  if (status === 'idle') return SAFE_TASK_HINTS.IDLE;

  if (status === 'waiting') {
    if (/(exec|shell|bash|command|cmd|terminal)/.test(combined)) return SAFE_TASK_HINTS.WAIT_EXEC;
    if (/(patch|edit|write|file|diff)/.test(combined)) return SAFE_TASK_HINTS.WAIT_PATCH;
    return SAFE_TASK_HINTS.WAIT_INPUT;
  }

  if (status === 'thinking') {
    if (/(reason|think|plan|analy)/.test(combined)) return SAFE_TASK_HINTS.THINK_PLAN;
    if (/(start|begin|user|instance|bootstrap)/.test(combined)) return SAFE_TASK_HINTS.TASK_START;
    return SAFE_TASK_HINTS.THINK_PLAN;
  }

  if (status === 'running') {
    if (tn==='exec' || tn==='wait') return SAFE_TASK_HINTS.GENERIC_TOOL;
    if (tn==='web_search') return SAFE_TASK_HINTS.WEB_SEARCH;
    if (/(test|pytest|vitest|jest|mocha|check)/.test(tn)) return SAFE_TASK_HINTS.RUN_TEST;
    if (/(apply_patch|patch|edit|write|replace|str_replace|multi_replace|create_file)/.test(combined)) {
      return SAFE_TASK_HINTS.EDIT_CODE;
    }
    if (/(exec|shell|bash|powershell|terminal|run_command|command\/start)/.test(combined)) {
      return SAFE_TASK_HINTS.EXEC_CMD;
    }
    if (/(read|view|grep|search|glob|find|list|ls|cat|rg)/.test(tn)) return SAFE_TASK_HINTS.READ_CODE;
    if (/(web|fetch|http|browser|url|docs)/.test(tn)) return SAFE_TASK_HINTS.WEB_SEARCH;
    if (/(mcp)/.test(combined)) return SAFE_TASK_HINTS.MCP_TOOL;
    return SAFE_TASK_HINTS.GENERIC_TOOL;
  }

  return SAFE_TASK_HINTS.IDLE;
}

export function isAllowlistedHint(text) {
  return typeof text === 'string' && VALID_HINT_SET.has(text);
}
