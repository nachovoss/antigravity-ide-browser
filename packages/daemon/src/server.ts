import crypto from 'node:crypto';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { URL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { BrowserManager } from './browserManager.js';
import { DAEMON_VERSION, removeDaemonInfo, writeDaemonInfoAtomic } from './state.js';
import type { KeyInputEvent, MouseInputEvent, ViewportPreset } from './types.js';

interface WsMessage {
  type: string;
  tabId?: string;
  windowId?: string;
  focused?: boolean;
  workspacePaths?: string[];
  url?: string;
  ephemeral?: boolean;
  enabled?: boolean;
  width?: number;
  height?: number;
  preset?: ViewportPreset;
  text?: string;
  mouse?: MouseInputEvent;
  key?: KeyInputEvent;
}

interface ConnectedWindow {
  windowId: string;
  focused: boolean;
  lastFocusedAt: number;
  workspacePaths: string[];
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 5 * 1024 * 1024) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text) as Record<string, unknown>);
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

export async function startDaemonServer(portOverride?: number): Promise<{ port: number; token: string; stop: () => Promise<void> }> {
  const token = crypto.randomBytes(32).toString('hex');
  const manager = new BrowserManager();
  const wsClients = new Map<string, WebSocket>();
  const tabSubscriptions = new Map<string, Set<string>>();
  const wsWindows = new Map<string, ConnectedWindow>();

  function normalizeFsPath(p: string): string {
    return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  }

  function resolveTargetWindowId(requestedWindowId?: string, workspacePath?: string): string | undefined {
    if (requestedWindowId) return requestedWindowId;
    const windows = Array.from(wsWindows.values());
    if (windows.length === 0) return undefined;

    let candidates = windows;
    if (workspacePath) {
      const target = normalizeFsPath(workspacePath);
      const matched = windows.filter((w) =>
        w.workspacePaths.some((wp) => {
          const norm = normalizeFsPath(wp);
          return target === norm || target.startsWith(`${norm}/`) || norm.startsWith(`${target}/`);
        }),
      );
      if (matched.length > 0) {
        candidates = matched;
      }
    }

    candidates.sort((a, b) => b.lastFocusedAt - a.lastFocusedAt);
    const focused = candidates.find((w) => w.focused);
    if (focused) return focused.windowId;

    return candidates[0]?.windowId;
  }

  function broadcast(
    eventType: string,
    payload: Record<string, unknown>,
    opts?: { onlySubscribedToTabId?: string; onlyWindowId?: string },
  ): void {
    const raw = JSON.stringify({ type: eventType, ...payload });
    for (const [clientId, ws] of wsClients.entries()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      if (opts?.onlySubscribedToTabId) {
        const subs = tabSubscriptions.get(clientId);
        if (!subs || !subs.has(opts.onlySubscribedToTabId)) continue;
      }
      if (opts?.onlyWindowId) {
        const win = wsWindows.get(clientId);
        if (!win || win.windowId !== opts.onlyWindowId) continue;
      }
      ws.send(raw);
    }
  }

  manager.on('tab_created', (p: { tab: { ownerWindowId?: string } }) => {
    broadcast('tab_created', p, p.tab.ownerWindowId ? { onlyWindowId: p.tab.ownerWindowId } : undefined);
  });
  manager.on('tab_updated', (p) => broadcast('tab_updated', p));
  manager.on('tab_closed', (p) => broadcast('tab_closed', p));
  manager.on('console', (p) => broadcast('console', p));
  manager.on('network', (p) => broadcast('network', p));
  manager.on('agent_activity', (p) => broadcast('agent_activity', p));
  manager.on('element_picked', (p) => broadcast('element_picked', p));
  manager.on('frame', (p: { tabId: string; data: string; metadata: Record<string, unknown> }) => {
    broadcast('frame', p, { onlySubscribedToTabId: p.tabId });
  });

  const server = http.createServer(async (req, res) => {
    try {
      const providedToken = req.headers['x-ide-browser-token'];
      if (providedToken !== token) {
        sendJson(res, 401, { error: 'Unauthorized' });
        return;
      }

      const method = req.method || 'GET';
      const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = parsedUrl.pathname;
      const actorHeader = req.headers['x-actor'];
      const actor: 'agent' | 'user' | undefined = actorHeader === 'agent' ? 'agent' : actorHeader === 'user' ? 'user' : undefined;

      if (method === 'GET' && pathname === '/health') {
        sendJson(res, 200, { ok: true, pid: process.pid, version: DAEMON_VERSION, tabs: manager.listTabs().length });
        return;
      }

      if (method === 'GET' && pathname === '/tabs') {
        sendJson(res, 200, { tabs: manager.listTabs() });
        return;
      }

      if (method === 'POST' && pathname === '/tabs') {
        const body = await readJsonBody(req);
        const requestedWindowId = typeof body.ownerWindowId === 'string' ? body.ownerWindowId : undefined;
        const workspacePath =
          typeof body.workspacePath === 'string'
            ? body.workspacePath
            : typeof req.headers['x-workspace-path'] === 'string'
              ? req.headers['x-workspace-path']
              : undefined;
        const ownerWindowId = resolveTargetWindowId(requestedWindowId, workspacePath);
        const tab = await manager.openTab({
          url: typeof body.url === 'string' ? body.url : undefined,
          ephemeral: Boolean(body.ephemeral),
          viewport: body.viewport as { width?: number; height?: number; preset?: ViewportPreset } | undefined,
          actor,
          ownerWindowId,
        });
        sendJson(res, 200, { tab });
        return;
      }

      if (method === 'GET' && pathname === '/picked-element') {
        const tabId = parsedUrl.searchParams.get('tabId') || undefined;
        sendJson(res, 200, { element: manager.getPickedElement(tabId) });
        return;
      }

      if (method === 'POST' && pathname === '/shutdown') {
        sendJson(res, 200, { ok: true });
        setTimeout(() => {
          void stop();
        }, 50);
        return;
      }

      const tabMatch = /^\/tabs\/([^/]+)(?:\/(.+))?$/.exec(pathname);
      if (tabMatch) {
        const tabId = decodeURIComponent(tabMatch[1]);
        const action = tabMatch[2] || '';

        if (method === 'DELETE' && action === '') {
          const closed = await manager.closeTab(tabId);
          sendJson(res, closed ? 200 : 404, { closed });
          return;
        }

        if (method === 'GET' && action === 'console') {
          const level = parsedUrl.searchParams.get('level') || undefined;
          const limit = parsedUrl.searchParams.get('limit') ? Number(parsedUrl.searchParams.get('limit')) : undefined;
          const clear = parsedUrl.searchParams.get('clear') === 'true';
          sendJson(res, 200, { logs: manager.getConsoleLogs(tabId, { level, limit, clear }) });
          return;
        }

        if (method === 'GET' && action === 'network') {
          const failedOnly = parsedUrl.searchParams.get('failedOnly') === 'true';
          const limit = parsedUrl.searchParams.get('limit') ? Number(parsedUrl.searchParams.get('limit')) : undefined;
          const clear = parsedUrl.searchParams.get('clear') === 'true';
          sendJson(res, 200, { requests: manager.getNetworkRequests(tabId, { failedOnly, limit, clear }) });
          return;
        }

        if (method === 'POST') {
          const body = await readJsonBody(req);
          switch (action) {
            case 'navigate': {
              const tab = await manager.navigate(tabId, String(body.url || ''), actor);
              sendJson(res, 200, { tab });
              return;
            }
            case 'back': {
              const tab = await manager.goBack(tabId, actor);
              sendJson(res, 200, { tab });
              return;
            }
            case 'forward': {
              const tab = await manager.goForward(tabId, actor);
              sendJson(res, 200, { tab });
              return;
            }
            case 'reload': {
              const tab = await manager.reload(tabId, actor);
              sendJson(res, 200, { tab });
              return;
            }
            case 'snapshot': {
              const maxLength = typeof body.maxLength === 'number' ? body.maxLength : undefined;
              const result = await manager.snapshot(tabId, maxLength);
              sendJson(res, 200, result);
              return;
            }
            case 'click': {
              const result = await manager.click(tabId, {
                ref: typeof body.ref === 'string' ? body.ref : undefined,
                selector: typeof body.selector === 'string' ? body.selector : undefined,
                x: typeof body.x === 'number' ? body.x : undefined,
                y: typeof body.y === 'number' ? body.y : undefined,
                button: body.button as 'left' | 'right' | 'middle' | undefined,
                clickCount: typeof body.clickCount === 'number' ? body.clickCount : undefined,
              });
              sendJson(res, 200, result);
              return;
            }
            case 'type': {
              const result = await manager.type(tabId, {
                text: String(body.text ?? ''),
                ref: typeof body.ref === 'string' ? body.ref : undefined,
                selector: typeof body.selector === 'string' ? body.selector : undefined,
                clear: typeof body.clear === 'boolean' ? body.clear : undefined,
                pressEnter: typeof body.pressEnter === 'boolean' ? body.pressEnter : undefined,
              });
              sendJson(res, 200, result);
              return;
            }
            case 'press-key': {
              const result = await manager.pressKey(tabId, String(body.key || ''));
              sendJson(res, 200, result);
              return;
            }
            case 'scroll': {
              await manager.scroll(tabId, {
                deltaX: typeof body.deltaX === 'number' ? body.deltaX : undefined,
                deltaY: typeof body.deltaY === 'number' ? body.deltaY : undefined,
                x: typeof body.x === 'number' ? body.x : undefined,
                y: typeof body.y === 'number' ? body.y : undefined,
              });
              sendJson(res, 200, { ok: true });
              return;
            }
            case 'hover': {
              await manager.hover(tabId, {
                ref: typeof body.ref === 'string' ? body.ref : undefined,
                selector: typeof body.selector === 'string' ? body.selector : undefined,
              });
              sendJson(res, 200, { ok: true });
              return;
            }
            case 'select-option': {
              const selected = await manager.selectOption(tabId, {
                value: String(body.value ?? ''),
                ref: typeof body.ref === 'string' ? body.ref : undefined,
                selector: typeof body.selector === 'string' ? body.selector : undefined,
              });
              sendJson(res, 200, { selected });
              return;
            }
            case 'viewport': {
              const tab = await manager.setViewport(
                tabId,
                {
                  preset: body.preset as ViewportPreset | undefined,
                  width: typeof body.width === 'number' ? body.width : undefined,
                  height: typeof body.height === 'number' ? body.height : undefined,
                },
                actor,
              );
              sendJson(res, 200, { tab });
              return;
            }
            case 'screenshot': {
              const result = await manager.screenshot(tabId, Boolean(body.fullPage));
              sendJson(res, 200, result);
              return;
            }
            case 'evaluate': {
              const value = await manager.evaluate(tabId, String(body.expression || ''));
              sendJson(res, 200, { value });
              return;
            }
            case 'wait': {
              const result = await manager.waitFor(tabId, {
                selector: typeof body.selector === 'string' ? body.selector : undefined,
                text: typeof body.text === 'string' ? body.text : undefined,
                loadState: body.loadState as 'load' | 'domcontentloaded' | 'networkidle' | undefined,
                timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
              });
              sendJson(res, 200, result);
              return;
            }
            case 'pick-mode': {
              const tab = await manager.setPickMode(tabId, Boolean(body.enabled));
              sendJson(res, 200, { tab });
              return;
            }
          }
        }
      }

      sendJson(res, 404, { error: `Not found: ${method} ${pathname}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: message });
    }
  });

  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const parsed = new URL(request.url || '/', 'http://127.0.0.1');
    if (parsed.pathname !== '/ws' || parsed.searchParams.get('token') !== token) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws) => {
    const clientId = crypto.randomBytes(6).toString('hex');
    wsClients.set(clientId, ws);
    tabSubscriptions.set(clientId, new Set());

    ws.on('message', async (rawData) => {
      let msg: WsMessage;
      try {
        msg = JSON.parse(rawData.toString()) as WsMessage;
      } catch {
        return;
      }

      try {
        const subs = tabSubscriptions.get(clientId)!;
        switch (msg.type) {
          case 'register_window':
            if (msg.windowId) {
              const now = Date.now();
              const isFocused = Boolean(msg.focused);
              if (isFocused) {
                for (const other of wsWindows.values()) {
                  other.focused = false;
                }
              }
              wsWindows.set(clientId, {
                windowId: msg.windowId,
                focused: isFocused,
                lastFocusedAt: isFocused ? now : now - 1000,
                workspacePaths: Array.isArray(msg.workspacePaths) ? msg.workspacePaths.filter((p) => typeof p === 'string') : [],
              });
              manager.assignOrphanTabsToWindow(msg.windowId);
              const ownedTabs = manager.listTabs().filter((t) => t.ownerWindowId === msg.windowId);
              ws.send(JSON.stringify({ type: 'init', tabs: ownedTabs }));
            }
            break;
          case 'window_focus': {
            const win = wsWindows.get(clientId);
            if (win) {
              const isFocused = Boolean(msg.focused);
              if (isFocused) {
                for (const other of wsWindows.values()) {
                  if (other !== win) other.focused = false;
                }
                win.lastFocusedAt = Date.now();
              }
              win.focused = isFocused;
            }
            break;
          }
          case 'subscribe_tab':
            if (msg.tabId) {
              subs.add(msg.tabId);
              await manager.subscribeScreencast(msg.tabId, clientId);
              const tabs = manager.listTabs();
              const tab = tabs.find((t) => t.id === msg.tabId);
              if (tab) {
                ws.send(JSON.stringify({ type: 'tab_updated', tab }));
                ws.send(
                  JSON.stringify({
                    type: 'console_history',
                    tabId: msg.tabId,
                    entries: manager.getConsoleLogs(msg.tabId, { limit: 200 }),
                  }),
                );
                ws.send(
                  JSON.stringify({
                    type: 'network_history',
                    tabId: msg.tabId,
                    entries: manager.getNetworkRequests(msg.tabId, { limit: 200 }),
                  }),
                );
              }
            }
            break;
          case 'unsubscribe_tab':
            if (msg.tabId) {
              subs.delete(msg.tabId);
              await manager.unsubscribeScreencast(msg.tabId, clientId);
            }
            break;
          case 'mouse':
            if (msg.tabId && msg.mouse) {
              await manager.dispatchMouse(msg.tabId, msg.mouse);
            }
            break;
          case 'key':
            if (msg.tabId && msg.key) {
              await manager.dispatchKey(msg.tabId, msg.key);
            }
            break;
          case 'paste':
            if (msg.tabId && typeof msg.text === 'string') {
              await manager.insertText(msg.tabId, msg.text);
            }
            break;
          case 'copy':
          case 'cut':
            if (msg.tabId) {
              const text = await manager.copySelection(msg.tabId, msg.type === 'cut');
              if (text) {
                ws.send(JSON.stringify({ type: 'clipboard_write', tabId: msg.tabId, text }));
              }
            }
            break;
          case 'resize':
            if (msg.tabId && msg.width && msg.height) {
              await manager.setViewport(msg.tabId, {
                preset: 'fit',
                width: msg.width,
                height: msg.height,
              });
            }
            break;
          case 'set_viewport':
            if (msg.tabId) {
              await manager.setViewport(msg.tabId, {
                preset: msg.preset,
                width: msg.width,
                height: msg.height,
              });
            }
            break;
          case 'navigate':
            if (msg.tabId && typeof msg.url === 'string') {
              await manager.navigate(msg.tabId, msg.url, 'user');
            }
            break;
          case 'back':
            if (msg.tabId) await manager.goBack(msg.tabId, 'user');
            break;
          case 'forward':
            if (msg.tabId) await manager.goForward(msg.tabId, 'user');
            break;
          case 'reload':
            if (msg.tabId) await manager.reload(msg.tabId, 'user');
            break;
          case 'pick_mode':
            if (msg.tabId) await manager.setPickMode(msg.tabId, Boolean(msg.enabled));
            break;
          case 'open_tab':
            await manager.openTab({
              url: msg.url,
              ephemeral: msg.ephemeral,
              actor: 'user',
              ownerWindowId: wsWindows.get(clientId)?.windowId,
            });
            break;
          case 'close_tab':
            if (msg.tabId) await manager.closeTab(msg.tabId);
            break;
          case 'clear_console':
            if (msg.tabId) manager.clearConsole(msg.tabId);
            break;
          case 'clear_network':
            if (msg.tabId) manager.clearNetwork(msg.tabId);
            break;
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        ws.send(JSON.stringify({ type: 'error', message }));
      }
    });

    ws.on('close', () => {
      wsClients.delete(clientId);
      tabSubscriptions.delete(clientId);
      wsWindows.delete(clientId);
      manager.unsubscribeClientFromAll(clientId);
    });
  });

  const listenPort = portOverride ?? (process.env.IDE_BROWSER_PORT ? Number(process.env.IDE_BROWSER_PORT) : 0);

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(listenPort, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Failed to bind daemon TCP port');
  }
  const port = address.port;

  writeDaemonInfoAtomic({
    pid: process.pid,
    port,
    token,
    startedAt: Date.now(),
    version: DAEMON_VERSION,
  });

  let stopped = false;
  async function stop(): Promise<void> {
    if (stopped) return;
    stopped = true;
    removeDaemonInfo(process.pid);
    for (const ws of wsClients.values()) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    wss.close();
    await manager.shutdown();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    process.exit(0);
  }

  return { port, token, stop };
}
