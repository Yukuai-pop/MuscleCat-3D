import test from 'node:test';
import assert from 'node:assert/strict';
import { initialState, reduce, display, validate, sanitizeProjectLabel, sanitizeSessionId } from '../src/shared/state.mjs';

const E = (status, t = 1000, extra = {}) => ({
  source: 'codex',
  sessionId: 'abc',
  status,
  timestampMs: t,
  eventId: 'id' + t,
  evidence: 'explicit-event',
  mode: 'live',
  ...extra,
});
const apply = (state, event) => reduce(state, event).state;

test('empty stays idle', () => assert.equal(display(initialState(), 0).status, 'idle'));
test('real status becomes matching clip', () => assert.equal(display(apply(initialState(), E('running')), 1000).clip, 'curl'));
test('waiting wins across sessions (I05)', () => {
  const a = apply(initialState(), E('running', 1100));
  const b = apply(a, E('waiting', 1000, { source: 'deepseek-harness', sessionId: 'dsh' }));
  assert.equal(display(b, 1200).source, 'deepseek-harness');
  assert.equal(display(b, 1200).status, 'waiting');
});
test('duplicates ignored (I06)', () => {
  const a = apply(initialState(), E('success'));
  assert.equal(reduce(a, E('success')).reason, 'duplicate');
});
test('out-of-order events ignored', () => {
  const a = apply(initialState(), E('waiting', 2000));
  assert.equal(reduce(a, E('running', 1000)).reason, 'older');
});
test('active timeout means unknown, not success (I06/I10)', () => {
  const a = apply(initialState(), E('running'));
  assert.equal(display(a, 200000).status, 'unknown');
});
test('waiting stale stays visibly waiting with stale flag', () => {
  const a = apply(initialState(), E('waiting'));
  const shown = display(a, 400000);
  assert.equal(shown.status, 'waiting');
  assert.equal(shown.stale, true);
});
test('terminal returns idle after grace', () => {
  const a = apply(initialState(), E('success'));
  assert.equal(display(a, 50000).status, 'idle');
});
test('quota requires explicit evidence (I10)', () => {
  assert.equal(validate(E('quota_empty'), 'live'), false);
  assert.equal(validate(E('quota_empty', 1000, { evidence: 'explicit-limit' }), 'live'), true);
});
test('waiting requires explicit evidence (I10)', () => {
  assert.equal(validate(E('waiting', 1000, { evidence: 'tool-event' }), 'live'), false);
});
test('reject raw prompt and absolute path (P02/P03)', () => {
  assert.equal(validate(E('running', 1000, { prompt: 'private' }), 'live'), false);
  assert.equal(validate(E('running', 1000, { projectLabel: 'C:\\Private' }), 'live'), false);
});
test('demo cannot pollute live state (I08)', () => {
  const demo = E('running', 1000, { source: 'fixture', mode: 'demo', evidence: 'fixture' });
  assert.equal(reduce(initialState(), demo).accepted, false);
  assert.equal(display(apply(initialState('demo'), demo), 1000).mode, 'demo');
});
test('multiple sessions retain bounded memory <= 256', () => {
  let state = initialState();
  for (let i = 0; i < 300; i++) state = apply(state, E('idle', i, { sessionId: 's' + i }));
  assert.equal(Object.keys(state.sessions).length, 256);
});
test('sanitizers strip paths and unsafe chars cleanly', () => {
  assert.equal(sanitizeProjectLabel('D:\\Users\\secret\\MuscleCat'), 'MuscleCat');
  assert.equal(sanitizeProjectLabel('--D-GitHub-MuscleCat--'), 'D-GitHub-MuscleCat');
  assert.equal(sanitizeSessionId('../bad/session id!'), 'bad_session_id');
});
