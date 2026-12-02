import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DaemonInfo } from './types.js';

export const APP_DATA_DIR = path.join(os.homedir(), '.gemini', 'antigravity-ide-browser');
export const DAEMON_FILE = path.join(APP_DATA_DIR, 'daemon.json');
export const PROFILE_DIR = path.join(APP_DATA_DIR, 'profile');
export const DAEMON_VERSION = '0.1.0';

export function ensureAppDirs(): void {
  fs.mkdirSync(APP_DATA_DIR, { recursive: true });
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
}

export function generateAuthToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function writeDaemonInfoAtomic(info: DaemonInfo): void {
  ensureAppDirs();
  const tmpPath = `${DAEMON_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(info, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, DAEMON_FILE);
}

export function removeDaemonInfo(expectedPid?: number): void {
  try {
    if (expectedPid !== undefined && fs.existsSync(DAEMON_FILE)) {
      const raw = fs.readFileSync(DAEMON_FILE, 'utf8');
      const parsed = JSON.parse(raw) as Partial<DaemonInfo>;
      if (parsed.pid !== expectedPid) {
        return;
      }
    }
    if (fs.existsSync(DAEMON_FILE)) {
      fs.unlinkSync(DAEMON_FILE);
    }
  } catch {
    // ignore cleanup errors
  }
}
