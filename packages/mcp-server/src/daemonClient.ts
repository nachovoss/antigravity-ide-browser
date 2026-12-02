import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface DaemonInfo {
  pid: number;
  port: number;
  token: string;
  startedAt: number;
  version: string;
}

const APP_DATA_DIR = path.join(os.homedir(), '.gemini', 'antigravity-ide-browser');
const DAEMON_FILE = path.join(APP_DATA_DIR, 'daemon.json');
const CONFIG_FILE = path.join(APP_DATA_DIR, 'config.json');

function readDaemonInfo(): DaemonInfo | null {
  try {
    if (!fs.existsSync(DAEMON_FILE)) return null;
    const parsed = JSON.parse(fs.readFileSync(DAEMON_FILE, 'utf8')) as DaemonInfo;
    if (!parsed.port || !parsed.token) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function pingDaemon(info: DaemonInfo): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${info.port}/health`, {
      headers: { 'x-ide-browser-token': info.token },
      signal: AbortSignal.timeout(1500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function resolveDaemonScript(): string {
  const fromEnv = process.env.IDE_BROWSER_DAEMON_SCRIPT;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;

  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) as { daemonScript?: string };
      if (cfg.daemonScript && fs.existsSync(cfg.daemonScript)) {
        return cfg.daemonScript;
      }
    }
  } catch {
    // ignore invalid config
  }

  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const sibling = path.resolve(__dirname, '../../daemon/dist/index.js');
  if (fs.existsSync(sibling)) return sibling;

  throw new Error(
    'Could not locate ide-browser daemon entrypoint. Set IDE_BROWSER_DAEMON_SCRIPT or run install-local.',
  );
}

let startLock: Promise<DaemonInfo> | null = null;

export async function ensureDaemon(): Promise<DaemonInfo> {
  const existing = readDaemonInfo();
  if (existing && (await pingDaemon(existing))) {
    return existing;
  }

  if (startLock) return startLock;

  startLock = (async () => {
    try {
      const scriptPath = resolveDaemonScript();
      fs.mkdirSync(APP_DATA_DIR, { recursive: true });
      const logPath = path.join(APP_DATA_DIR, 'daemon.log');
      const outFd = fs.openSync(logPath, 'a');

      const child = spawn(process.execPath, [scriptPath], {
        detached: true,
        stdio: ['ignore', outFd, outFd],
        windowsHide: true,
        env: { ...process.env },
      });
      child.unref();
      fs.closeSync(outFd);

      const deadline = Date.now() + 15000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 200));
        const info = readDaemonInfo();
        if (info && (await pingDaemon(info))) {
          return info;
        }
      }
      throw new Error(`Timed out waiting for ide-browser daemon to start (check ${logPath})`);
    } finally {
      startLock = null;
    }
  })();

  return startLock;
}

export async function callDaemon<T = unknown>(
  method: 'GET' | 'POST' | 'DELETE',
  endpoint: string,
  body?: unknown,
): Promise<T> {
  const info = await ensureDaemon();
  const res = await fetch(`http://127.0.0.1:${info.port}${endpoint}`, {
    method,
    headers: {
      'x-ide-browser-token': info.token,
      'x-actor': 'agent',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  try {
    parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new Error(`Daemon returned non-JSON response (${res.status}): ${text}`);
  }

  if (!res.ok) {
    throw new Error(typeof parsed.error === 'string' ? parsed.error : `Daemon error ${res.status}`);
  }
  return parsed as T;
}
