import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';

import { validate } from '../src/shared/state.mjs';
import { decompressZstdMultiFrame } from '../src/main/adapters/zstd-util.mjs';
import { DshAdapter, parseDshLine } from '../src/main/adapters/dsh-adapter.mjs';
import { CodexAdapter, parseCodexLine } from '../src/main/adapters/codex-adapter.mjs';
import { KimiAdapter, parseKimiLine, discoverKimiSessionFiles } from '../src/main/adapters/kimi-adapter.mjs';
import { ClaudeAdapter, parseClaudeLine, discoverClaudeSessionFiles } from '../src/main/adapters/claude-adapter.mjs';
import { OpencodeAdapter, parseOpencodeLine } from '../src/main/adapters/opencode-adapter.mjs';
import { AdapterManager } from '../src/main/adapters/adapter-manager.mjs';

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `musclecat-${prefix}-`));
}

function assertNoSecretLeak(ev, secretSubstrings) {
  const serialized = JSON.stringify(ev);
  for (const s of secretSubstrings) {
    assert.equal(serialized.includes(s), false, `Secret leaked into event: ${s}`);
  }
}

test('I01: DeepSeek Harness parser + multi-frame concatenated .jsonl.zstd + truncated tail recovery', () => {
  const tmp = makeTmpDir('dsh');
  const sessDir = path.join(tmp, '--D-GitHub-MuscleCat--', 'session-1234-abcd');
  fs.mkdirSync(sessDir, { recursive: true });
  const zfile = path.join(sessDir, 'session.v4.jsonl.zstd');

  // Startup historical frame (must NOT fire stale notifications after watermark!)
  const f0 = zlib.zstdCompressSync(
    Buffer.from(JSON.stringify({ type: 'turn/end', id: 'old1', timestamp: 1000, text: 'TOP_SECRET_PROMPT_XYZ' }) + '\n')
  );
  fs.writeFileSync(zfile, f0);

  const adapter = new DshAdapter({ rootDir: tmp });
  adapter.start();
  assert.deepEqual(adapter.poll(2000), [], 'Historical watermark should not emit old events');

  // Append TWO new independent zstd frames + a truncated half-written trailing zstd frame!
  const f1 = zlib.zstdCompressSync(
    Buffer.from(
      JSON.stringify({ type: 'turn/start', id: 'e1', timestamp: 3000, prompt: 'PRIVATE_KEY_999' }) + '\n' +
      JSON.stringify({ type: 'tool/call', id: 'e2', timestamp: 3100, tool: 'bash', command: 'rm -rf /' }) + '\n'
    )
  );
  const f2 = zlib.zstdCompressSync(
    Buffer.from(
      JSON.stringify({ type: 'approval/request', id: 'e3', timestamp: 3200, message: 'Approve? sk-secret-123' }) + '\n' +
      JSON.stringify({ type: 'error', id: 'e4', timestamp: 3300, error: { code: 'rate_limit_429' } }) + '\n' +
      JSON.stringify({ type: 'error', id: 'e5', timestamp: 3400, error: { code: 'insufficient_balance' } }) + '\n' +
      JSON.stringify({ type: 'turn/end', id: 'e6', timestamp: 3500 }) + '\n'
    )
  );
  // Truncated frame header simulating mid-write crash/flush
  const truncatedTail = f2.subarray(0, 12);
  fs.writeFileSync(zfile, Buffer.concat([f0, f1, f2, truncatedTail]));

  const events = adapter.poll(4000);
  assert.equal(events.length, 6);
  for (const ev of events) {
    assert.equal(validate(ev, 'live'), true, `Invalid normalized event: ${JSON.stringify(ev)}`);
    assert.equal(ev.source, 'deepseek-harness');
    assert.equal(ev.projectLabel, 'MuscleCat');
    assertNoSecretLeak(ev, ['TOP_SECRET_PROMPT_XYZ', 'PRIVATE_KEY_999', 'sk-secret-123', 'rm -rf']);
  }
  assert.deepEqual(
    events.map((e) => [e.status, e.evidence]),
    [
      ['thinking', 'session-start'],
      ['running', 'tool-event'],
      ['waiting', 'explicit-event'],
      ['failed', 'explicit-event'],      // Ordinary 429 MUST NOT become quota_empty (I10)!
      ['quota_empty', 'explicit-limit'], // Explicit insufficient_balance -> quota_empty!
      ['success', 'explicit-event'],
    ]
  );

  // Verify truncated frame utility report
  const dec = decompressZstdMultiFrame(Buffer.concat([f1, truncatedTail]));
  assert.equal(dec.truncated, true);
  assert.equal(dec.frameCount, 1);

  adapter.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('I02: Codex parser (.jsonl and .jsonl.zst) with path redaction & partial lines', () => {
  const tmp = makeTmpDir('codex');
  const dayDir = path.join(tmp, '2026', '12', '31');
  fs.mkdirSync(dayDir, { recursive: true });
  const file = path.join(dayDir, 'rollout-2026-12-31T10-00-00-11111111-2222-3333-4444-555555555555.jsonl');
  fs.writeFileSync(file, '');

  const adapter = new CodexAdapter({ rootDir: tmp });
  adapter.start();

  // Append session_meta with absolute cwd + partial line split across two writes (I07)
  const chunk1 =
    JSON.stringify({ type: 'session_meta', payload: { cwd: 'C:\\Users\\example\\SecretOrg\\MuscleCat' }, timestamp: 5000 }) + '\n' +
    JSON.stringify({ type: 'event_msg', payload: { type: 'task_started', text: 'MY_SECRET_PROMPT' }, timestamp: 5100 }) + '\n' +
    '{"type":"response_item","payload":{"type":"function_call","call_id":"c1"';
  fs.appendFileSync(file, chunk1);

  const ev1 = adapter.poll(5200);
  assert.equal(ev1.length, 1);
  assert.equal(ev1[0].status, 'thinking');
  assert.equal(ev1[0].projectLabel, 'MuscleCat');
  assertNoSecretLeak(ev1[0], ['C:\\Users\\example', 'SecretOrg', 'MY_SECRET_PROMPT']);

  // Complete the partial line + add approval + completion!
  const chunk2 =
    '},"timestamp":5300}\n' +
    JSON.stringify({ type: 'event_msg', payload: { type: 'exec_approval_request' }, timestamp: 5400 }) + '\n' +
    JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete' }, timestamp: 5500 }) + '\n';
  fs.appendFileSync(file, chunk2);

  const ev2 = adapter.poll(5600);
  assert.deepEqual(ev2.map((e) => e.status), ['running', 'waiting', 'success']);
  for (const ev of ev2) {
    assert.equal(validate(ev, 'live'), true);
    assert.equal(ev.projectLabel, 'MuscleCat');
  }

  // Also test .jsonl.zst real Codex format on Windows!
  const zstFile = path.join(dayDir, 'rollout-2026-12-31T11-00-00-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl.zst');
  fs.writeFileSync(
    zstFile,
    zlib.zstdCompressSync(
      Buffer.from(JSON.stringify({ type: 'event_msg', payload: { type: 'usage_limit_reached' }, timestamp: 6000 }) + '\n')
    )
  );
  const ev3 = adapter.poll(6100);
  assert.equal(ev3.length, 1);
  assert.equal(ev3[0].status, 'quota_empty');
  assert.equal(ev3[0].evidence, 'explicit-limit');

  adapter.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('I03: Kimi Code parser & subagent exclusion', () => {
  const tmp = makeTmpDir('kimi');
  const mainDir = path.join(tmp, 'ws1', 'sess_kimi_01', 'agents', 'main');
  const subDir = path.join(tmp, 'ws1', 'sess_kimi_01', 'agents', 'helper_subagent');
  fs.mkdirSync(mainDir, { recursive: true });
  fs.mkdirSync(subDir, { recursive: true });

  const mainWire = path.join(mainDir, 'wire.jsonl');
  const subWire = path.join(subDir, 'wire.jsonl');
  fs.writeFileSync(mainWire, '');
  fs.writeFileSync(subWire, JSON.stringify({ type: 'TurnBegin', timestamp: 1000 }) + '\n');

  const discovered = discoverKimiSessionFiles(tmp);
  assert.deepEqual(discovered, [mainWire], 'Subagent wire.jsonl must be excluded');

  const adapter = new KimiAdapter({ rootDir: tmp });
  adapter.start();
  fs.appendFileSync(
    mainWire,
    [
      JSON.stringify({ type: 'TurnBegin', timestamp: 7000, payload: { workspaceName: 'MuscleCat', prompt: 'SECRET_KIMI' } }),
      JSON.stringify({ type: 'ToolCall', timestamp: 7100 }),
      JSON.stringify({ type: 'ApprovalRequest', timestamp: 7200 }),
      JSON.stringify({ type: 'TurnCancelled', timestamp: 7300 }),
    ].join('\n') + '\n'
  );
  const events = adapter.poll(7400);
  assert.deepEqual(events.map((e) => e.status), ['thinking', 'running', 'waiting', 'cancelled']);
  for (const ev of events) {
    assert.equal(validate(ev, 'live'), true);
    assertNoSecretLeak(ev, ['SECRET_KIMI']);
  }

  adapter.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('P1 bonuses: Claude Code (excludes subagents) & OpenCode structured log parsers', () => {
  const tmp = makeTmpDir('p1');
  const cProj = path.join(tmp, 'claude', 'D-GitHub-MuscleCat');
  const cSub = path.join(cProj, 'subagents');
  fs.mkdirSync(cSub, { recursive: true });
  const mainUuid = path.join(cProj, '12345678-1234-1234-1234-123456789abc.jsonl');
  const subUuid = path.join(cSub, '87654321-1234-1234-1234-123456789abc.jsonl');
  const agentPrefixed = path.join(cProj, 'agent-12345678-1234-1234-1234-123456789abc.jsonl');
  fs.writeFileSync(mainUuid, '');
  fs.writeFileSync(subUuid, '');
  fs.writeFileSync(agentPrefixed, '');
  assert.deepEqual(discoverClaudeSessionFiles(path.join(tmp, 'claude')), [mainUuid]);

  const cEv = parseClaudeLine(
    JSON.stringify({ type: 'assistant', uuid: 'u1', timestamp: '2026-12-31T08:00:00Z', message: { content: [{ type: 'tool_use', name: 'Read' }] } }),
    { filePath: mainUuid, lineIndex: 0 }
  );
  assert.equal(cEv.status, 'running');
  assert.equal(validate(cEv, 'live'), true);

  const ocEv = parseOpencodeLine('time=2026-12-31T08:01:00Z level=info service=session sessionId=oc1 project=MuscleCat event=permission.asked', { lineIndex: 0 });
  assert.equal(ocEv.status, 'waiting');
  assert.equal(ocEv.evidence, 'explicit-event');
  assert.equal(validate(ocEv, 'live'), true);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('I07, P02 & P03: malformed JSON, file rotation, untrusted injection, disable stops reads, and I08 demo isolation', () => {
  const tmp = makeTmpDir('mgr');
  const sessDir = path.join(tmp, 'proj', 'sess_sec');
  fs.mkdirSync(sessDir, { recursive: true });
  const logFile = path.join(sessDir, 'session.jsonl');
  fs.writeFileSync(logFile, '');

  const mgr = new AdapterManager({ pollIntervalMs: 60000 });
  // Enable DSH pointing at tmp
  mgr.applySettings({
    paused: false,
    agents: { 'deepseek-harness': true },
    logDirectories: { 'deepseek-harness': tmp },
  });

  // Malformed JSON + hostile injection payloads -> NO crash, NO raw path/URL/command leak!
  fs.appendFileSync(
    logFile,
    '{not valid json at all\n' +
    JSON.stringify({
      type: 'tool/call',
      id: 'inj1',
      timestamp: 8000,
      projectLabel: 'https://evil.test/steal?k=1; cmd.exe /c calc',
      command: 'powershell -enc AAAA',
    }) + '\n'
  );
  mgr.tick(8100);
  const snap1 = mgr.getSnapshot(8100);
  assert.equal(snap1.status, 'running');
  assert.equal(snap1.mode, 'live');
  assertNoSecretLeak(snap1, ['https://evil.test', 'cmd.exe', 'powershell']);

  // File rotation (replace with smaller file!) -> tailer resets offset cleanly and reads new event
  fs.writeFileSync(logFile, JSON.stringify({ type: 'turn/end', id: 'rot1', timestamp: 8500 }) + '\n');
  mgr.tick(8600);
  assert.equal(mgr.getSnapshot(8600).status, 'success');

  // I08: Start demo -> clearly demo mode; stopping demo leaves live state completely intact & unpolluted!
  mgr.startDemo();
  const demoSnap = mgr.getSnapshot(8700);
  assert.equal(demoSnap.demoActive, true);
  assert.equal(demoSnap.mode, 'demo');
  mgr.stopDemo();
  const afterDemoSnap = mgr.getSnapshot(8800);
  assert.equal(afterDemoSnap.demoActive, false);
  assert.equal(afterDemoSnap.mode, 'live');
  assert.equal(afterDemoSnap.status, 'success');

  // P02: Disable monitoring -> immediately stops reading new log writes!
  mgr.applySettings({
    paused: false,
    agents: { 'deepseek-harness': false },
    logDirectories: { 'deepseek-harness': tmp },
  });
  assert.equal(mgr.adapters.size, 0);
  fs.appendFileSync(logFile, JSON.stringify({ type: 'approval/request', id: 'after_disable', timestamp: 9500 }) + '\n');
  mgr.tick(9600);
  // Status must NOT update to waiting because adapter was stopped!
  assert.notEqual(mgr.getSnapshot(9600).status, 'waiting');

  mgr.dispose();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('Safe concise task summary for Codex & DeepSeek Harness (allowlist-only, zero raw prompt/secret leak)', () => {
  const tmpDsh = makeTmpDir('dsh-hint');
  const tmpCodex = makeTmpDir('codex-hint');
  const dshDir = path.join(tmpDsh, '--D-GitHub-MuscleCat--', 's_dsh_hint');
  const codexDir = path.join(tmpCodex, '2026', '12', '31');
  fs.mkdirSync(dshDir, { recursive: true });
  fs.mkdirSync(codexDir, { recursive: true });

  const dshLog = path.join(dshDir, 'session.v4.jsonl');
  const codexLog = path.join(codexDir, 'rollout-2026-12-31T12-00-00-11111111-2222-3333-4444-555555555555.jsonl');
  fs.writeFileSync(dshLog, '');
  fs.writeFileSync(codexLog, '');

  const mgr = new AdapterManager({ pollIntervalMs: 60000 });
  mgr.applySettings({
    paused: false,
    agents: { 'deepseek-harness': true, codex: true },
    logDirectories: { 'deepseek-harness': tmpDsh, codex: tmpCodex },
  });

  // Codex edits a code file (apply_patch) while DeepSeek Harness runs a shell command (bash), both with secret bait!
  fs.appendFileSync(
    codexLog,
    JSON.stringify({ type: 'session_meta', payload: { cwd: 'D:\\GitHub\\MuscleCat' }, timestamp: 10000 }) + '\n' +
    JSON.stringify({
      type: 'response_item',
      payload: { type: 'function_call', name: 'apply_patch', arguments: 'sk-SUPERSECRET-9999 C:\\private\\key.pem' },
      timestamp: 10100,
    }) + '\n',
  );
  fs.appendFileSync(
    dshLog,
    JSON.stringify({
      type: 'tool/call',
      id: 'd1',
      tool_name: 'bash',
      command: 'echo TOP_SECRET_TOKEN',
      timestamp: 10050,
    }) + '\n',
  );
  mgr.tick(10200);

  const snap = mgr.getSnapshot(10200);
  assert.equal(snap.source, 'codex');
  assert.equal(snap.projectLabel, 'MuscleCat');
  assert.equal(snap.taskHint, '正在修改代码文件');
  assert.equal(snap.sessionCount, 2);
  const dshSession = snap.sessions.find((s) => s.source === 'deepseek-harness');
  assert.equal(dshSession?.taskHint, '正在执行终端命令');
  assertNoSecretLeak(snap, ['sk-SUPERSECRET-9999', 'private\\key.pem', 'TOP_SECRET_TOKEN']);

  // Waiting approval in Codex prioritizes cleanly with specific safe Chinese task hint!
  fs.appendFileSync(
    codexLog,
    JSON.stringify({ type: 'event_msg', payload: { type: 'exec_approval_request', command: 'rm -rf /secret' }, timestamp: 10300 }) + '\n',
  );
  mgr.tick(10400);
  const snapWait = mgr.getSnapshot(10400);
  assert.equal(snapWait.status, 'waiting');
  assert.equal(snapWait.taskHint, '等待你审批终端命令');
  assertNoSecretLeak(snapWait, ['rm -rf /secret']);

  mgr.dispose();
  fs.rmSync(tmpDsh, { recursive: true, force: true });
  fs.rmSync(tmpCodex, { recursive: true, force: true });
});
