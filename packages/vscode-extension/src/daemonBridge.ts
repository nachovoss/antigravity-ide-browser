import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as vscode from 'vscode';
import WebSocket from 'ws';

export type ViewportPreset = 'fit' | 'desktop' | 'tablet' | 'mobile' | 'custom';

export interface TabState {
  id: string;
  ownerWindowId?: string;
  ephemeral: boolean;
  url: string;
  title: string;
  favicon?: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  viewport: { width: number; height: number; preset: ViewportPreset };
  pickMode: boolean;
  agentBusy: boolean;
  agentAction?: string;
}

export interface ConsoleEntry {
  id: string;
  tabId: string;
  level: 'log' | 'info' | 'warn' | 'error' | 'debug';
  text: string;
  timestamp: number;
  url?: string;
  line?: number;
  column?: number;
}

export interface NetworkEntry {
  id: string;
  tabId: string;
  method: string;
  url: string;
  resourceType: string;
  status?: number;
  statusText?: string;
  failed: boolean;
  failureText?: string;
  startedAt: number;
  durationMs?: number;
}

export interface PickedElement {
  tabId: string;
  tagName: string;
  id?: string;
  className?: string;
  cssSelector: string;
  role?: string;
  ariaLabel?: string;
  text: string;
  attributes: Record<string, string>;
  rect: { x: number; y: number; width: number; height: number };
  outerHTML: string;
  url: string;
  pageTitle: string;
  screenshotBase64?: string;
  timestamp: number;
}

interface DaemonInfo {
  pid: number;
  port: number;
  token: string;
}

interface LocalConfig {
  daemonScript?: string;
  nodePath?: string;
}

const APP_DATA_DIR = path.join(os.homedir(), '.gemini', 'antigravity-ide-browser');
const DAEMON_FILE = path.join(APP_DATA_DIR, 'daemon.json');
const CONFIG_FILE = path.join(APP_DATA_DIR, 'config.json');

export class DaemonBridge extends EventEmitter {
  readonly windowId = crypto.randomBytes(6).toString('hex');
  private ws: WebSocket | null = null;
  private info: DaemonInfo | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private disposed = false;
  private connecting = false;
  private subscribedTabs = new Set<string>();

  startBackgroundPolling(): void {
    void this.tryConnectExisting();
    if (!this.pollTimer) {
      this.pollTimer = setInterval(() => {
        if (!this.disposed && (!this.ws || this.ws.readyState !== WebSocket.OPEN)) {
          void this.tryConnectExisting();
        }
      }, 2000);
    }
  }

  private readLocalConfig(): LocalConfig {
    try {
      if (!fs.existsSync(CONFIG_FILE)) return {};
      return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')) as LocalConfig;
    } catch {
      return {};
    }
  }

  private readDaemonInfo(): DaemonInfo | null {
    try {
      if (!fs.existsSync(DAEMON_FILE)) return null;
      const parsed = JSON.parse(fs.readFileSync(DAEMON_FILE, 'utf8')) as DaemonInfo;
      if (!parsed.port || !parsed.token) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  private async ping(info: DaemonInfo): Promise<boolean> {
    try {
      const res = await fetch(`http://127.0.0.1:${info.port}/health`, {
        headers: { 'x-ide-browser-token': info.token },
        signal: AbortSignal.timeout(1200),
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  private resolveDaemonScript(): string {
    const setting = vscode.workspace.getConfiguration('antigravityIdeBrowser').get<string>('daemonScript');
    if (setting && fs.existsSync(setting)) return setting;

    const cfg = this.readLocalConfig();
    if (cfg.daemonScript && fs.existsSync(cfg.daemonScript)) return cfg.daemonScript;

    const bundled = path.resolve(__dirname, '../../daemon/dist/index.js');
    if (fs.existsSync(bundled)) return bundled;

    throw new Error(
      'Cannot locate IDE Browser daemon script. Configure antigravityIdeBrowser.daemonScript or run npm run install:local.',
    );
  }

  private async tryConnectExisting(): Promise<boolean> {
    if (this.disposed || this.connecting) return false;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return true;

    const info = this.readDaemonInfo();
    if (!info) return false;
    if (!(await this.ping(info))) return false;

    return this.connectWs(info);
  }

  async ensureRunningAndConnected(): Promise<DaemonInfo> {
    const existing = this.readDaemonInfo();
    if (existing && (await this.ping(existing))) {
      await this.connectWs(existing);
      return existing;
    }

    const scriptPath = this.resolveDaemonScript();
    const cfg = this.readLocalConfig();
    const nodeCmd = cfg.nodePath && fs.existsSync(cfg.nodePath) ? cfg.nodePath : 'node';

    fs.mkdirSync(APP_DATA_DIR, { recursive: true });
    const logPath = path.join(APP_DATA_DIR, 'daemon.log');
    const outFd = fs.openSync(logPath, 'a');

    try {
      const child = spawn(nodeCmd, [scriptPath], {
        detached: true,
        stdio: ['ignore', outFd, outFd],
        windowsHide: true,
        env: { ...process.env },
      });
      child.unref();
    } finally {
      fs.closeSync(outFd);
    }

    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 200));
      const info = this.readDaemonInfo();
      if (info && (await this.ping(info))) {
        await this.connectWs(info);
        return info;
      }
    }
    throw new Error(`Timed out starting IDE Browser daemon (see ${logPath}).`);
  }

  private connectWs(info: DaemonInfo): Promise<boolean> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.info?.port === info.port) {
      return Promise.resolve(true);
    }
    if (this.connecting) return Promise.resolve(false);
    this.connecting = true;

    return new Promise((resolve) => {
      if (this.ws) {
        try {
          this.ws.close();
        } catch {
          // ignore
        }
        this.ws = null;
      }

      const ws = new WebSocket(`ws://127.0.0.1:${info.port}/ws?token=${encodeURIComponent(info.token)}`);
      this.info = info;

      ws.once('open', () => {
        this.connecting = false;
        this.ws = ws;
        const workspacePaths = (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath);
        ws.send(
          JSON.stringify({
            type: 'register_window',
            windowId: this.windowId,
            focused: vscode.window.state.focused,
            workspacePaths,
          }),
        );
        for (const tabId of this.subscribedTabs) {
          ws.send(JSON.stringify({ type: 'subscribe_tab', tabId }));
        }
        resolve(true);
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString()) as { type: string; [key: string]: unknown };
          this.emit('daemon_event', msg);
        } catch {
          // ignore malformed event
        }
      });

      ws.on('close', () => {
        this.connecting = false;
        if (this.ws === ws) {
          this.ws = null;
        }
      });

      ws.once('error', () => {
        this.connecting = false;
        if (this.ws === ws) {
          this.ws = null;
        }
        resolve(false);
      });
    });
  }

  updateFocus(focused: boolean): void {
    this.send({ type: 'window_focus', windowId: this.windowId, focused });
  }

  async listTabs(): Promise<TabState[]> {
    const info = this.readDaemonInfo();
    if (!info || !(await this.ping(info))) return [];
    try {
      const res = await fetch(`http://127.0.0.1:${info.port}/tabs`, {
        headers: { 'x-ide-browser-token': info.token },
        signal: AbortSignal.timeout(2000),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as { tabs?: TabState[] };
      return data.tabs ?? [];
    } catch {
      return [];
    }
  }

  async closeTab(tabId: string): Promise<void> {
    const info = this.readDaemonInfo();
    if (!info) return;
    await fetch(`http://127.0.0.1:${info.port}/tabs/${encodeURIComponent(tabId)}`, {
      method: 'DELETE',
      headers: { 'x-ide-browser-token': info.token },
    }).catch(() => {});
  }

  async openTab(opts: { url?: string; ephemeral?: boolean }): Promise<TabState> {
    const info = await this.ensureRunningAndConnected();
    const res = await fetch(`http://127.0.0.1:${info.port}/tabs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-ide-browser-token': info.token,
        'x-actor': 'user',
      },
      body: JSON.stringify({ ...opts, ownerWindowId: this.windowId }),
    });
    const data = (await res.json()) as { tab?: TabState; error?: string };
    if (!res.ok || !data.tab) {
      throw new Error(data.error || `Failed to open tab (${res.status})`);
    }
    return data.tab;
  }

  subscribeTab(tabId: string): void {
    this.subscribedTabs.add(tabId);
    this.send({ type: 'subscribe_tab', tabId });
  }

  unsubscribeTab(tabId: string): void {
    this.subscribedTabs.delete(tabId);
    this.send({ type: 'unsubscribe_tab', tabId });
  }

  send(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
