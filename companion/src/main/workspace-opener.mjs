/**
 * Safe workspace opener (I09 & P03 security boundary).
 * NEVER executes commands, arbitrary URLs, or untrusted log paths.
 * Only opens a directory explicitly registered by the user in settings.registeredWorkspaces,
 * after validating absolute path shape, absence of shell/URL protocols, and real directory existence.
 */

import fs from 'node:fs';
import path from 'node:path';

const FORBIDDEN_PATTERN = /^(https?|file|javascript|cmd|powershell|ms-settings|shell):/i;
const SHELL_META_PATTERN = /[;&|`$<>^!\r\n\0]/;

export function resolveSafeWorkspacePath(projectLabel, registeredWorkspaces) {
  if (typeof projectLabel !== 'string' || !projectLabel.trim()) {
    return { ok: false, reason: 'missing-label' };
  }
  const cleanLabel = projectLabel.trim();
  if (/[\/\\\r\n\0]/.test(cleanLabel) || FORBIDDEN_PATTERN.test(cleanLabel) || SHELL_META_PATTERN.test(cleanLabel)) {
    return { ok: false, reason: 'unsafe-label' };
  }
  if (!Array.isArray(registeredWorkspaces) || registeredWorkspaces.length === 0) {
    return { ok: false, reason: 'no-registered-workspaces' };
  }
  const match = registeredWorkspaces.find(
    (w) => w && typeof w.label === 'string' && w.label.trim().toLowerCase() === cleanLabel.toLowerCase()
  );
  if (!match || typeof match.path !== 'string') {
    return { ok: false, reason: 'unregistered-project' };
  }
  const rawPath = match.path.trim();
  if (!rawPath || FORBIDDEN_PATTERN.test(rawPath) || SHELL_META_PATTERN.test(rawPath)) {
    return { ok: false, reason: 'unsafe-path' };
  }
  if (!path.isAbsolute(rawPath) || /^[\\/]{2}/.test(rawPath)) return {ok:false,reason:'not-local'};
  const resolved = path.resolve(rawPath);
  if (!path.isAbsolute(resolved)) {
    return { ok: false, reason: 'not-absolute' };
  }
  try {
    const st = fs.statSync(resolved);
    if (!st.isDirectory()) {
      return { ok: false, reason: 'not-directory' };
    }
    const real = fs.realpathSync(resolved);
    return { ok: true, path: real, label: match.label };
  } catch {
    return { ok: false, reason: 'missing-on-disk' };
  }
}
