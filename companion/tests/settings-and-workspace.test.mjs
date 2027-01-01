import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createDefaultSettings, sanitizeSettings, anyAgentEnabled } from '../src/shared/settings-schema.mjs';
import { SettingsStore } from '../src/main/settings-store.mjs';
import { resolveSafeWorkspacePath } from '../src/main/workspace-opener.mjs';

test('P01: fresh default config has zero monitoring, zero autostart, zero telemetry, companion mode', () => {
  const cfg = createDefaultSettings();
  assert.equal(cfg.mode, 'companion');
  assert.equal(cfg.launchAtLogin, false);
  assert.equal(cfg.telemetryEnabled, false);
  assert.equal(cfg.giftSeen, false);
  assert.equal(anyAgentEnabled(cfg), false);
  for (const val of Object.values(cfg.agents)) {
    assert.equal(val, false);
  }
  // Telemetry can never be flipped on via config patch
  const patched = sanitizeSettings({ telemetryEnabled: true, scale: 99 });
  assert.equal(patched.telemetryEnabled, false);
  assert.equal(patched.scale, 1.5);
});

test('D05: settings store atomic write, reload persistence & corrupt file fallback', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musclecat-cfg-'));
  const store = new SettingsStore(dir);
  assert.equal(store.load().petName, '小橘');

  store.update({ petName: '橘座铁哥', scale: 1.25, alwaysOnTop: false, position: { x: 120, y: 240 }, giftSeen: true });

  const reloaded = new SettingsStore(dir).load();
  assert.equal(reloaded.petName, '橘座铁哥');
  assert.equal(reloaded.scale, 1.25);
  assert.equal(reloaded.alwaysOnTop, false);
  assert.deepEqual(reloaded.position, { x: 120, y: 240 });
  assert.equal(reloaded.giftSeen, true);

  // Corrupt JSON falls back gracefully without crashing
  fs.writeFileSync(path.join(dir, 'settings.json'), '{broken json');
  const recovered = new SettingsStore(dir).load();
  assert.equal(recovered.petName, '小橘');
  assert.equal(anyAgentEnabled(recovered), false);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('I09 & P03: workspace opener ONLY allows registered real local directories, blocks URLs/commands/unregistered paths', () => {
  const realDir = fs.mkdtempSync(path.join(os.tmpdir(), 'musclecat-ws-'));
  const registered = [
    { label: 'MuscleCat', path: realDir },
    { label: 'EvilUrl', path: 'https://evil.example.com' },
    { label: 'EvilCmd', path: 'C:\\Windows\\System32\\cmd.exe & calc' },
  ];

  const okRes = resolveSafeWorkspacePath('MuscleCat', registered);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.path, fs.realpathSync(realDir));

  // Reject unregistered, URLs, path traversal, shell metacharacters!
  assert.equal(resolveSafeWorkspacePath('UnknownProj', registered).ok, false);
  assert.equal(resolveSafeWorkspacePath('EvilUrl', registered).ok, false);
  assert.equal(resolveSafeWorkspacePath('EvilCmd', registered).ok, false);
  assert.equal(resolveSafeWorkspacePath('C:\\Windows\\System32', registered).ok, false);
  assert.equal(resolveSafeWorkspacePath('https://phishing.test', registered).ok, false);
  assert.equal(resolveSafeWorkspacePath('MuscleCat; calc.exe', registered).ok, false);

  fs.rmSync(realDir, { recursive: true, force: true });
});
