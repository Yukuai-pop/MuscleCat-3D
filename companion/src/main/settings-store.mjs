/**
 * Atomic settings store in Electron userData (or custom dir for tests).
 * Writes via temp file + rename to prevent corruption on power loss.
 * Zero network calls, zero telemetry.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createDefaultSettings, sanitizeSettings } from '../shared/settings-schema.mjs';

export class SettingsStore {
  constructor(dirPath, fileName = 'settings.json') {
    this.dirPath = dirPath;
    this.filePath = path.join(dirPath, fileName);
    this.settings = createDefaultSettings();
  }

  load() {
    try {
      if (!fs.existsSync(this.filePath)) {
        this.settings = createDefaultSettings();
        return this.get();
      }
      const rawText = fs.readFileSync(this.filePath, 'utf8');
      const parsed = JSON.parse(rawText);
      this.settings = sanitizeSettings(parsed, createDefaultSettings());
    } catch {
      // Corrupt config falls back safely to privacy-preserving defaults without crashing
      this.settings = createDefaultSettings();
    }
    return this.get();
  }

  get() {
    return structuredClone(this.settings);
  }

  update(patch) {
    const merged = {
      ...this.settings,
      ...(patch && typeof patch === 'object' ? patch : {}),
      agents: {
        ...this.settings.agents,
        ...(patch?.agents && typeof patch.agents === 'object' ? patch.agents : {}),
      },
      logDirectories: {
        ...this.settings.logDirectories,
        ...(patch?.logDirectories && typeof patch.logDirectories === 'object' ? patch.logDirectories : {}),
      },
    };
    this.settings = sanitizeSettings(merged, createDefaultSettings());
    this.save();
    return this.get();
  }

  save() {
    fs.mkdirSync(this.dirPath, { recursive: true });
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    const body = JSON.stringify(this.settings, null, 2) + '\n';
    fs.writeFileSync(tmpPath, body, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, this.filePath);
  }
}
