import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { chromium, type Browser, type BrowserContext, type CDPSession, type Page } from 'playwright';
import { clearPickerOverlay, highlightElementAt, pickElementAt } from './picker.js';
import { focusAndClearRef, resolveRefCenter, selectRefOption, takePageSnapshot, type SnapshotResult } from './snapshot.js';
import { PROFILE_DIR, ensureAppDirs } from './state.js';
import {
  VIEWPORT_PRESETS,
  type ConsoleEntry,
  type KeyInputEvent,
  type MouseInputEvent,
  type NetworkEntry,
  type PickedElement,
  type TabState,
  type ViewportPreset,
  type ViewportState,
} from './types.js';

const MAX_RING_BUFFER = 500;
const LAUNCH_ARGS = ['--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check'];

interface TabController {
  state: TabState;
  page: Page;
  cdp: CDPSession;
  ownContext?: BrowserContext;
  reusedInitialPage: boolean;
  subscribers: Set<string>;
  screencastRunning: boolean;
  consoleLogs: ConsoleEntry[];
  networkRequests: NetworkEntry[];
  requestMap: WeakMap<object, NetworkEntry>;
  lastPickedElement?: PickedElement;
  closing: boolean;
}

export interface OpenTabOptions {
  url?: string;
  ephemeral?: boolean;
  viewport?: { width?: number; height?: number; preset?: ViewportPreset };
  actor?: 'agent' | 'user';
  ownerWindowId?: string;
}

export class BrowserManager extends EventEmitter {
  private persistentContext: BrowserContext | null = null;
  private persistentInitPromise: Promise<BrowserContext> | null = null;
  private initialPersistentPageAvailable = true;

  private ephemeralBrowser: Browser | null = null;
  private ephemeralInitPromise: Promise<Browser> | null = null;

  private tabs = new Map<string, TabController>();
  private lastPickedElement: PickedElement | undefined;
  private shuttingDown = false;

  private async ensurePersistentContext(): Promise<BrowserContext> {
    if (this.persistentContext) return this.persistentContext;
    if (this.persistentInitPromise) return this.persistentInitPromise;

    this.persistentInitPromise = (async () => {
      ensureAppDirs();
      const baseOpts = {
        headless: true,
        viewport: { width: 1280, height: 800 },
        args: LAUNCH_ARGS,
      };
      const attempts: Array<{ label: string; channel?: string }> = [
        { label: 'bundled chromium' },
        { label: 'chrome', channel: 'chrome' },
        { label: 'msedge', channel: 'msedge' },
      ];
      let lastError: unknown;
      for (const attempt of attempts) {
        try {
          const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
            ...baseOpts,
            ...(attempt.channel ? { channel: attempt.channel } : {}),
          });
          this.persistentContext = ctx;
          this.initialPersistentPageAvailable = ctx.pages().length > 0;
          ctx.on('close', () => {
            this.persistentContext = null;
            this.persistentInitPromise = null;
          });
          return ctx;
        } catch (err) {
          lastError = err;
        }
      }
      this.persistentInitPromise = null;
      throw new Error(`Failed to launch persistent Chromium browser: ${String(lastError)}`);
    })();

    return this.persistentInitPromise;
  }

  private async ensureEphemeralBrowser(): Promise<Browser> {
    if (this.ephemeralBrowser?.isConnected()) return this.ephemeralBrowser;
    if (this.ephemeralInitPromise) return this.ephemeralInitPromise;

    this.ephemeralInitPromise = (async () => {
      const baseOpts = {
        headless: true,
        args: LAUNCH_ARGS,
      };
      const attempts: Array<{ label: string; channel?: string }> = [
        { label: 'bundled chromium' },
        { label: 'chrome', channel: 'chrome' },
        { label: 'msedge', channel: 'msedge' },
      ];
      let lastError: unknown;
      for (const attempt of attempts) {
        try {
          const browser = await chromium.launch({
            ...baseOpts,
            ...(attempt.channel ? { channel: attempt.channel } : {}),
          });
          this.ephemeralBrowser = browser;
          browser.on('disconnected', () => {
            this.ephemeralBrowser = null;
            this.ephemeralInitPromise = null;
          });
          return browser;
        } catch (err) {
          lastError = err;
        }
      }
      this.ephemeralInitPromise = null;
      throw new Error(`Failed to launch ephemeral Chromium browser: ${String(lastError)}`);
    })();

    return this.ephemeralInitPromise;
  }

  private resolveViewport(input?: { width?: number; height?: number; preset?: ViewportPreset }): ViewportState {
    const preset: ViewportPreset = input?.preset ?? 'desktop';
    if (preset !== 'fit' && preset !== 'custom' && preset in VIEWPORT_PRESETS) {
      const dims = VIEWPORT_PRESETS[preset];
      return {
        width: input?.width ?? dims.width,
        height: input?.height ?? dims.height,
        preset,
      };
    }
    return {
      width: Math.max(240, Math.min(3840, Math.round(input?.width ?? 1280))),
      height: Math.max(240, Math.min(2400, Math.round(input?.height ?? 800))),
      preset,
    };
  }

  private async registerPage(
    page: Page,
    ephemeral: boolean,
    viewport: ViewportState,
    ownContext?: BrowserContext,
    reusedInitialPage = false,
    ownerWindowId?: string,
  ): Promise<TabController> {
    const id = crypto.randomBytes(6).toString('hex');
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const cdp = await page.context().newCDPSession(page);

    const state: TabState = {
      id,
      ownerWindowId,
      ephemeral,
      url: page.url() || 'about:blank',
      title: 'New Tab',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      viewport,
      pickMode: false,
      agentBusy: false,
    };

    const ctrl: TabController = {
      state,
      page,
      cdp,
      ownContext,
      reusedInitialPage,
      subscribers: new Set<string>(),
      screencastRunning: false,
      consoleLogs: [],
      networkRequests: [],
      requestMap: new WeakMap(),
      closing: false,
    };

    this.tabs.set(id, ctrl);
    this.wirePageEvents(ctrl);
    this.emit('tab_created', { tab: { ...ctrl.state } });
    return ctrl;
  }

  private wirePageEvents(ctrl: TabController): void {
    const { page, cdp } = ctrl;
    const tabId = ctrl.state.id;

    cdp.on('Page.screencastFrame', (payload) => {
      cdp.send('Page.screencastFrameAck', { sessionId: payload.sessionId }).catch(() => {});
      if (ctrl.subscribers.size > 0) {
        this.emit('frame', {
          tabId,
          data: payload.data,
          metadata: payload.metadata,
        });
      }
    });

    page.on('console', (msg) => {
      const rawType = msg.type();
      const level: ConsoleEntry['level'] =
        rawType === 'warning'
          ? 'warn'
          : rawType === 'error'
            ? 'error'
            : rawType === 'info'
              ? 'info'
              : rawType === 'debug'
                ? 'debug'
                : 'log';
      const loc = msg.location();
      const entry: ConsoleEntry = {
        id: crypto.randomBytes(4).toString('hex'),
        tabId,
        level,
        text: msg.text(),
        timestamp: Date.now(),
        url: loc.url || undefined,
        line: loc.lineNumber,
        column: loc.columnNumber,
      };
      this.pushRing(ctrl.consoleLogs, entry);
      this.emit('console', { tabId, entry });
    });

    page.on('pageerror', (err) => {
      const entry: ConsoleEntry = {
        id: crypto.randomBytes(4).toString('hex'),
        tabId,
        level: 'error',
        text: err.stack || err.message || String(err),
        timestamp: Date.now(),
      };
      this.pushRing(ctrl.consoleLogs, entry);
      this.emit('console', { tabId, entry });
    });

    page.on('request', (req) => {
      const entry: NetworkEntry = {
        id: crypto.randomBytes(4).toString('hex'),
        tabId,
        method: req.method(),
        url: req.url(),
        resourceType: req.resourceType(),
        failed: false,
        startedAt: Date.now(),
      };
      ctrl.requestMap.set(req, entry);
      this.pushRing(ctrl.networkRequests, entry);
      this.emit('network', { tabId, entry });
    });

    page.on('response', (res) => {
      const req = res.request();
      const entry = ctrl.requestMap.get(req);
      if (!entry) return;
      entry.status = res.status();
      entry.statusText = res.statusText();
      entry.failed = res.status() >= 400;
      entry.durationMs = Date.now() - entry.startedAt;
      this.emit('network', { tabId, entry: { ...entry } });
    });

    page.on('requestfailed', (req) => {
      const entry = ctrl.requestMap.get(req);
      if (!entry) return;
      entry.failed = true;
      entry.failureText = req.failure()?.errorText || 'Request failed';
      entry.durationMs = Date.now() - entry.startedAt;
      this.emit('network', { tabId, entry: { ...entry } });
    });

    page.on('framenavigated', (frame) => {
      if (frame !== page.mainFrame()) return;
      ctrl.state.url = frame.url();
      ctrl.state.loading = true;
      void this.refreshNavigationState(ctrl);
    });

    page.on('domcontentloaded', () => {
      void this.refreshNavigationState(ctrl);
      if (ctrl.subscribers.size > 0) {
        if (!ctrl.screencastRunning) void this.startScreencast(ctrl);
        void this.captureAndEmitFrame(ctrl);
      }
    });

    page.on('load', () => {
      ctrl.state.loading = false;
      void this.refreshNavigationState(ctrl);
      if (ctrl.subscribers.size > 0) {
        if (!ctrl.screencastRunning) void this.startScreencast(ctrl);
        void this.captureAndEmitFrame(ctrl);
      }
    });

    page.on('popup', (popup) => {
      void this.registerPage(popup, ctrl.state.ephemeral, { ...ctrl.state.viewport }, undefined, false, ctrl.state.ownerWindowId);
    });

    page.on('close', () => {
      if (!ctrl.closing && !this.shuttingDown) {
        this.tabs.delete(tabId);
        this.emit('tab_closed', { tabId });
        if (ctrl.ownContext) {
          ctrl.ownContext.close().catch(() => {});
        }
      }
    });
  }

  private pushRing<T>(arr: T[], item: T): void {
    arr.push(item);
    if (arr.length > MAX_RING_BUFFER) {
      arr.splice(0, arr.length - MAX_RING_BUFFER);
    }
  }

  private async refreshNavigationState(ctrl: TabController): Promise<void> {
    if (ctrl.closing || ctrl.page.isClosed()) return;
    try {
      const [title, history, favicon] = await Promise.all([
        ctrl.page.title().catch(() => ''),
        ctrl.cdp.send('Page.getNavigationHistory').catch(() => null) as Promise<{
          currentIndex: number;
          entries: unknown[];
        } | null>,
        ctrl.page
          .evaluate(() => {
            const link =
              document.querySelector('link[rel="icon"]') ||
              document.querySelector('link[rel="shortcut icon"]') ||
              document.querySelector('link[rel*="icon"]');
            return link instanceof HTMLLinkElement ? link.href : undefined;
          })
          .catch(() => undefined),
      ]);

      ctrl.state.url = ctrl.page.url() || ctrl.state.url;
      ctrl.state.title = title || ctrl.state.url || 'New Tab';
      if (favicon) ctrl.state.favicon = favicon;
      if (history && Array.isArray(history.entries)) {
        ctrl.state.canGoBack = history.currentIndex > 0;
        ctrl.state.canGoForward = history.currentIndex < history.entries.length - 1;
      }
      this.emit('tab_updated', { tab: { ...ctrl.state } });
    } catch {
      // ignore transient errors during page teardown
    }
  }

  private getTabOrThrow(tabId: string): TabController {
    const ctrl = this.tabs.get(tabId);
    if (!ctrl || ctrl.closing) {
      throw new Error(`Tab not found: ${tabId}`);
    }
    return ctrl;
  }

  private async withAgentActivity<T>(
    tabId: string,
    action: string,
    actor: 'agent' | 'user' | undefined,
    fn: (ctrl: TabController) => Promise<T>,
  ): Promise<T> {
    const ctrl = this.getTabOrThrow(tabId);
    if (actor === 'agent') {
      ctrl.state.agentBusy = true;
      ctrl.state.agentAction = action;
      this.emit('agent_activity', { tabId, busy: true, action });
    }
    try {
      return await fn(ctrl);
    } finally {
      if (actor === 'agent') {
        ctrl.state.agentBusy = false;
        ctrl.state.agentAction = undefined;
        this.emit('agent_activity', { tabId, busy: false });
      }
    }
  }

  listTabs(): TabState[] {
    return Array.from(this.tabs.values()).map((c) => ({ ...c.state }));
  }

  assignOrphanTabsToWindow(windowId: string): void {
    for (const ctrl of this.tabs.values()) {
      if (!ctrl.state.ownerWindowId) {
        ctrl.state.ownerWindowId = windowId;
      }
    }
  }

  async openTab(opts: OpenTabOptions = {}): Promise<TabState> {
    const ephemeral = Boolean(opts.ephemeral);
    const viewport = this.resolveViewport(opts.viewport);
    let page: Page;
    let ownContext: BrowserContext | undefined;
    let reusedInitial = false;

    if (ephemeral) {
      const browser = await this.ensureEphemeralBrowser();
      ownContext = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
      page = await ownContext.newPage();
    } else {
      const ctx = await this.ensurePersistentContext();
      const existing = ctx.pages();
      if (this.initialPersistentPageAvailable && existing.length > 0 && !this.hasTabForPage(existing[0])) {
        this.initialPersistentPageAvailable = false;
        page = existing[0];
        reusedInitial = true;
      } else {
        page = await ctx.newPage();
      }
    }

    const ctrl = await this.registerPage(page, ephemeral, viewport, ownContext, reusedInitial, opts.ownerWindowId);
    if (opts.url) {
      await this.navigate(ctrl.state.id, opts.url, opts.actor);
    }
    return { ...ctrl.state };
  }

  private hasTabForPage(page: Page): boolean {
    for (const ctrl of this.tabs.values()) {
      if (ctrl.page === page) return true;
    }
    return false;
  }

  async closeTab(tabId: string): Promise<boolean> {
    const ctrl = this.tabs.get(tabId);
    if (!ctrl || ctrl.closing) return false;
    ctrl.closing = true;
    await this.stopScreencast(ctrl);
    this.tabs.delete(tabId);
    this.emit('tab_closed', { tabId });
    try {
      if (!ctrl.page.isClosed()) {
        await ctrl.page.close();
      }
      if (ctrl.ownContext) {
        await ctrl.ownContext.close();
      }
    } catch {
      // ignore close errors
    }
    return true;
  }

  private normalizeUrl(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return 'about:blank';
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return trimmed;
    if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(trimmed)) {
      return `http://${trimmed}`;
    }
    if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/.*)?$/.test(trimmed)) {
      return `https://${trimmed}`;
    }
    return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
  }

  async navigate(tabId: string, url: string, actor?: 'agent' | 'user'): Promise<TabState> {
    return this.withAgentActivity(tabId, `Navigating to ${url}`, actor, async (ctrl) => {
      const normalized = this.normalizeUrl(url);
      ctrl.state.loading = true;
      this.emit('tab_updated', { tab: { ...ctrl.state } });
      try {
        await ctrl.page.goto(normalized, { waitUntil: 'domcontentloaded', timeout: 30000 });
      } finally {
        ctrl.state.loading = false;
        await this.refreshNavigationState(ctrl);
      }
      return { ...ctrl.state };
    });
  }

  async goBack(tabId: string, actor?: 'agent' | 'user'): Promise<TabState> {
    return this.withAgentActivity(tabId, 'Going back', actor, async (ctrl) => {
      await ctrl.page.goBack({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => null);
      await this.refreshNavigationState(ctrl);
      return { ...ctrl.state };
    });
  }

  async goForward(tabId: string, actor?: 'agent' | 'user'): Promise<TabState> {
    return this.withAgentActivity(tabId, 'Going forward', actor, async (ctrl) => {
      await ctrl.page.goForward({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => null);
      await this.refreshNavigationState(ctrl);
      return { ...ctrl.state };
    });
  }

  async reload(tabId: string, actor?: 'agent' | 'user'): Promise<TabState> {
    return this.withAgentActivity(tabId, 'Reloading page', actor, async (ctrl) => {
      ctrl.state.loading = true;
      this.emit('tab_updated', { tab: { ...ctrl.state } });
      try {
        await ctrl.page.reload({ waitUntil: 'domcontentloaded', timeout: 30000 });
      } finally {
        ctrl.state.loading = false;
        await this.refreshNavigationState(ctrl);
      }
      return { ...ctrl.state };
    });
  }

  private async captureAndEmitFrame(ctrl: TabController): Promise<void> {
    if (ctrl.closing || ctrl.page.isClosed() || ctrl.subscribers.size === 0) return;
    try {
      const shot = (await ctrl.cdp.send('Page.captureScreenshot', {
        format: 'jpeg',
        quality: 82,
      })) as { data?: string };
      if (shot?.data && ctrl.subscribers.size > 0 && !ctrl.closing) {
        this.emit('frame', { tabId: ctrl.state.id, data: shot.data, metadata: {} });
      }
    } catch {
      // ignore if page is mid-navigation
    }
  }

  async subscribeScreencast(tabId: string, subscriberId: string): Promise<void> {
    const ctrl = this.tabs.get(tabId);
    if (!ctrl || ctrl.closing) return;
    ctrl.subscribers.add(subscriberId);
    if (!ctrl.screencastRunning) {
      await this.startScreencast(ctrl);
    }
    await this.captureAndEmitFrame(ctrl);
  }

  async unsubscribeScreencast(tabId: string, subscriberId: string): Promise<void> {
    const ctrl = this.tabs.get(tabId);
    if (!ctrl) return;
    ctrl.subscribers.delete(subscriberId);
    if (ctrl.subscribers.size === 0 && ctrl.screencastRunning) {
      await this.stopScreencast(ctrl);
    }
  }

  unsubscribeClientFromAll(subscriberId: string): void {
    for (const ctrl of this.tabs.values()) {
      if (ctrl.subscribers.has(subscriberId)) {
        void this.unsubscribeScreencast(ctrl.state.id, subscriberId);
      }
    }
  }

  private async startScreencast(ctrl: TabController): Promise<void> {
    if (ctrl.closing || ctrl.page.isClosed() || ctrl.screencastRunning) return;
    try {
      ctrl.screencastRunning = true;
      await ctrl.cdp.send('Page.startScreencast', {
        format: 'jpeg',
        quality: 82,
        maxWidth: ctrl.state.viewport.width,
        maxHeight: ctrl.state.viewport.height,
        everyNthFrame: 1,
      });
    } catch {
      ctrl.screencastRunning = false;
    }
  }

  private async stopScreencast(ctrl: TabController): Promise<void> {
    if (!ctrl.screencastRunning) return;
    ctrl.screencastRunning = false;
    try {
      await ctrl.cdp.send('Page.stopScreencast');
    } catch {
      // ignore
    }
  }

  async setViewport(
    tabId: string,
    opts: { preset?: ViewportPreset; width?: number; height?: number },
    actor?: 'agent' | 'user',
  ): Promise<TabState> {
    return this.withAgentActivity(tabId, 'Changing viewport', actor, async (ctrl) => {
      const next = this.resolveViewport(opts);
      const changed =
        next.width !== ctrl.state.viewport.width ||
        next.height !== ctrl.state.viewport.height ||
        next.preset !== ctrl.state.viewport.preset;

      ctrl.state.viewport = next;
      if (changed) {
        const wasRunning = ctrl.screencastRunning;
        if (wasRunning) await this.stopScreencast(ctrl);
        await ctrl.page.setViewportSize({ width: next.width, height: next.height });
        if (wasRunning && ctrl.subscribers.size > 0) await this.startScreencast(ctrl);
        this.emit('tab_updated', { tab: { ...ctrl.state } });
        if (ctrl.subscribers.size > 0) {
          void this.captureAndEmitFrame(ctrl);
        }
      }
      return { ...ctrl.state };
    });
  }

  async setPickMode(tabId: string, enabled: boolean): Promise<TabState> {
    const ctrl = this.getTabOrThrow(tabId);
    ctrl.state.pickMode = enabled;
    if (!enabled) {
      await clearPickerOverlay(ctrl.page);
    }
    this.emit('tab_updated', { tab: { ...ctrl.state } });
    return { ...ctrl.state };
  }

  async dispatchMouse(tabId: string, event: MouseInputEvent): Promise<void> {
    const ctrl = this.tabs.get(tabId);
    if (!ctrl || ctrl.closing || ctrl.page.isClosed()) return;

    if (ctrl.state.pickMode) {
      if (event.type === 'mouseMoved') {
        await highlightElementAt(ctrl.page, event.x, event.y);
      } else if (event.type === 'mousePressed' && (event.button === undefined || event.button === 'left')) {
        const picked = await pickElementAt(ctrl.page, tabId, event.x, event.y);
        ctrl.state.pickMode = false;
        if (picked) {
          ctrl.lastPickedElement = picked;
          this.lastPickedElement = picked;
          this.emit('element_picked', { tabId, element: picked });
        }
        this.emit('tab_updated', { tab: { ...ctrl.state } });
      }
      return;
    }

    await ctrl.cdp
      .send('Input.dispatchMouseEvent', {
        type: event.type,
        x: event.x,
        y: event.y,
        button: event.button ?? 'none',
        clickCount: event.clickCount ?? (event.type === 'mousePressed' || event.type === 'mouseReleased' ? 1 : 0),
        deltaX: event.deltaX ?? 0,
        deltaY: event.deltaY ?? 0,
        modifiers: event.modifiers ?? 0,
      })
      .catch(() => {});
  }

  async dispatchKey(tabId: string, event: KeyInputEvent): Promise<void> {
    const ctrl = this.tabs.get(tabId);
    if (!ctrl || ctrl.closing || ctrl.page.isClosed()) return;

    if (event.type === 'keyDown' && event.key === 'Escape' && ctrl.state.pickMode) {
      await this.setPickMode(tabId, false);
      return;
    }

    const modifiers = event.modifiers ?? 0;
    const hasAccel = (modifiers & 2) !== 0 || (modifiers & 4) !== 0; // ctrl or meta
    const hasAlt = (modifiers & 1) !== 0;
    const hasShift = (modifiers & 8) !== 0;
    const lowerKey = event.key.toLowerCase();

    let commands: string[] | undefined;
    if (event.type === 'keyDown' && hasAccel && !hasAlt) {
      if (lowerKey === 'a') commands = ['selectAll'];
      else if (lowerKey === 'z') commands = hasShift ? ['redo'] : ['undo'];
      else if (lowerKey === 'y') commands = ['redo'];
    }

    const isPrintable =
      event.type === 'keyDown' &&
      event.key.length === 1 &&
      !hasAccel &&
      !hasAlt;

    await ctrl.cdp
      .send('Input.dispatchKeyEvent', {
        type: event.type,
        key: event.key,
        code: event.code,
        text: event.text ?? (isPrintable ? event.key : undefined),
        unmodifiedText: isPrintable ? event.key : undefined,
        windowsVirtualKeyCode: event.keyCode,
        nativeVirtualKeyCode: event.keyCode,
        modifiers,
        ...(commands ? { commands } : {}),
      })
      .catch(() => {});
  }

  async insertText(tabId: string, text: string): Promise<void> {
    const ctrl = this.tabs.get(tabId);
    if (!ctrl || ctrl.closing || ctrl.page.isClosed()) return;
    await ctrl.cdp.send('Input.insertText', { text }).catch(() => {});
  }

  async copySelection(tabId: string, cut = false): Promise<string> {
    const ctrl = this.tabs.get(tabId);
    if (!ctrl || ctrl.closing || ctrl.page.isClosed()) return '';
    try {
      const selected = await ctrl.page.evaluate(() => {
        const active = document.activeElement;
        if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
          const start = active.selectionStart ?? 0;
          const end = active.selectionEnd ?? 0;
          if (end > start) {
            return active.value.slice(start, end);
          }
        }
        return window.getSelection()?.toString() || '';
      });
      if (cut && selected) {
        await ctrl.cdp
          .send('Input.dispatchKeyEvent', {
            type: 'keyDown',
            key: 'x',
            code: 'KeyX',
            modifiers: 2,
            commands: ['cut'],
          })
          .catch(() => {});
        await ctrl.cdp
          .send('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: 'x',
            code: 'KeyX',
            modifiers: 2,
          })
          .catch(() => {});
      }
      return selected;
    } catch {
      return '';
    }
  }

  async snapshot(tabId: string, maxLength?: number): Promise<SnapshotResult> {
    return this.withAgentActivity(tabId, 'Reading page snapshot', 'agent', async (ctrl) => {
      return takePageSnapshot(ctrl.page, maxLength);
    });
  }

  async click(
    tabId: string,
    opts: { ref?: string; selector?: string; x?: number; y?: number; button?: 'left' | 'right' | 'middle'; clickCount?: number },
  ): Promise<{ clicked: string }> {
    const desc = opts.ref ? `Clicking [${opts.ref}]` : opts.selector ? `Clicking ${opts.selector}` : `Clicking (${opts.x}, ${opts.y})`;
    return this.withAgentActivity(tabId, desc, 'agent', async (ctrl) => {
      const button = opts.button ?? 'left';
      const clickCount = opts.clickCount ?? 1;

      if (opts.ref) {
        const pt = await resolveRefCenter(ctrl.page, opts.ref);
        if (!pt) {
          throw new Error(`Element ref "${opts.ref}" not found or no longer visible. Run browser_snapshot again.`);
        }
        await ctrl.page.mouse.click(pt.x, pt.y, { button, clickCount });
        await this.refreshNavigationState(ctrl);
        return { clicked: `ref:${opts.ref} (${pt.tagName}) at (${pt.x}, ${pt.y})` };
      }
      if (opts.selector) {
        await ctrl.page.locator(opts.selector).first().click({ button, clickCount, timeout: 10000 });
        await this.refreshNavigationState(ctrl);
        return { clicked: `selector:${opts.selector}` };
      }
      if (typeof opts.x === 'number' && typeof opts.y === 'number') {
        await ctrl.page.mouse.click(opts.x, opts.y, { button, clickCount });
        await this.refreshNavigationState(ctrl);
        return { clicked: `point:(${opts.x}, ${opts.y})` };
      }
      throw new Error('Provide ref, selector, or x/y coordinates to click.');
    });
  }

  async type(
    tabId: string,
    opts: { text: string; ref?: string; selector?: string; clear?: boolean; pressEnter?: boolean },
  ): Promise<{ typed: number }> {
    return this.withAgentActivity(tabId, `Typing into ${opts.ref || opts.selector || 'focused element'}`, 'agent', async (ctrl) => {
      const shouldClear = opts.clear ?? true;
      if (opts.ref) {
        const ok = await focusAndClearRef(ctrl.page, opts.ref, shouldClear);
        if (!ok) {
          throw new Error(`Element ref "${opts.ref}" not found or no longer visible. Run browser_snapshot again.`);
        }
        await ctrl.page.keyboard.type(opts.text, { delay: 10 });
      } else if (opts.selector) {
        const loc = ctrl.page.locator(opts.selector).first();
        await loc.click({ timeout: 10000 });
        if (shouldClear) {
          await loc.fill('');
        }
        await loc.type(opts.text, { delay: 10 });
      } else {
        await ctrl.page.keyboard.type(opts.text, { delay: 10 });
      }

      if (opts.pressEnter) {
        await ctrl.page.keyboard.press('Enter');
      }
      await this.refreshNavigationState(ctrl);
      return { typed: opts.text.length };
    });
  }

  async pressKey(tabId: string, key: string): Promise<{ key: string }> {
    return this.withAgentActivity(tabId, `Pressing ${key}`, 'agent', async (ctrl) => {
      await ctrl.page.keyboard.press(key);
      await this.refreshNavigationState(ctrl);
      return { key };
    });
  }

  async scroll(tabId: string, opts: { deltaX?: number; deltaY?: number; x?: number; y?: number }): Promise<void> {
    return this.withAgentActivity(tabId, 'Scrolling page', 'agent', async (ctrl) => {
      const x = opts.x ?? Math.round(ctrl.state.viewport.width / 2);
      const y = opts.y ?? Math.round(ctrl.state.viewport.height / 2);
      await ctrl.page.mouse.move(x, y);
      await ctrl.page.mouse.wheel(opts.deltaX ?? 0, opts.deltaY ?? 400);
    });
  }

  async hover(tabId: string, opts: { ref?: string; selector?: string }): Promise<void> {
    return this.withAgentActivity(tabId, `Hovering ${opts.ref || opts.selector}`, 'agent', async (ctrl) => {
      if (opts.ref) {
        const pt = await resolveRefCenter(ctrl.page, opts.ref);
        if (!pt) throw new Error(`Element ref "${opts.ref}" not found.`);
        await ctrl.page.mouse.move(pt.x, pt.y);
        return;
      }
      if (opts.selector) {
        await ctrl.page.locator(opts.selector).first().hover({ timeout: 10000 });
        return;
      }
      throw new Error('Provide ref or selector to hover.');
    });
  }

  async selectOption(tabId: string, opts: { value: string; ref?: string; selector?: string }): Promise<string[]> {
    return this.withAgentActivity(tabId, `Selecting option "${opts.value}"`, 'agent', async (ctrl) => {
      if (opts.ref) {
        const res = await selectRefOption(ctrl.page, opts.ref, opts.value);
        if (!res) throw new Error(`Element ref "${opts.ref}" is not a <select> or not found.`);
        return res;
      }
      if (opts.selector) {
        return ctrl.page.locator(opts.selector).first().selectOption(opts.value, { timeout: 10000 });
      }
      throw new Error('Provide ref or selector to select option.');
    });
  }

  async screenshot(tabId: string, fullPage = false): Promise<{ base64: string; width: number; height: number }> {
    return this.withAgentActivity(tabId, 'Capturing screenshot', 'agent', async (ctrl) => {
      const buf = await ctrl.page.screenshot({ type: 'png', fullPage });
      return {
        base64: buf.toString('base64'),
        width: ctrl.state.viewport.width,
        height: ctrl.state.viewport.height,
      };
    });
  }

  getConsoleLogs(tabId: string, opts: { level?: string; limit?: number; clear?: boolean } = {}): ConsoleEntry[] {
    const ctrl = this.getTabOrThrow(tabId);
    let logs = ctrl.consoleLogs;
    if (opts.level && opts.level !== 'all') {
      logs = logs.filter((l) => l.level === opts.level);
    }
    const limit = opts.limit ?? 100;
    const sliced = logs.slice(-limit);
    if (opts.clear) {
      ctrl.consoleLogs = [];
    }
    return sliced;
  }

  getNetworkRequests(
    tabId: string,
    opts: { failedOnly?: boolean; limit?: number; clear?: boolean } = {},
  ): NetworkEntry[] {
    const ctrl = this.getTabOrThrow(tabId);
    let reqs = ctrl.networkRequests;
    if (opts.failedOnly) {
      reqs = reqs.filter((r) => r.failed);
    }
    const limit = opts.limit ?? 100;
    const sliced = reqs.slice(-limit);
    if (opts.clear) {
      ctrl.networkRequests = [];
    }
    return sliced;
  }

  clearConsole(tabId: string): void {
    const ctrl = this.tabs.get(tabId);
    if (ctrl) ctrl.consoleLogs = [];
  }

  clearNetwork(tabId: string): void {
    const ctrl = this.tabs.get(tabId);
    if (ctrl) ctrl.networkRequests = [];
  }

  async evaluate(tabId: string, expression: string): Promise<unknown> {
    return this.withAgentActivity(tabId, 'Evaluating JS', 'agent', async (ctrl) => {
      return ctrl.page.evaluate((expr: string) => {
        const fn = new Function(`return (${expr})`);
        try {
          return fn();
        } catch {
          const stmt = new Function(expr);
          return stmt();
        }
      }, expression);
    });
  }

  async waitFor(
    tabId: string,
    opts: { selector?: string; text?: string; loadState?: 'load' | 'domcontentloaded' | 'networkidle'; timeoutMs?: number },
  ): Promise<{ ok: boolean }> {
    return this.withAgentActivity(tabId, 'Waiting for condition', 'agent', async (ctrl) => {
      const timeout = opts.timeoutMs ?? 10000;
      if (opts.selector) {
        await ctrl.page.locator(opts.selector).first().waitFor({ state: 'visible', timeout });
      } else if (opts.text) {
        await ctrl.page.getByText(opts.text).first().waitFor({ state: 'visible', timeout });
      } else if (opts.loadState) {
        await ctrl.page.waitForLoadState(opts.loadState, { timeout });
      } else {
        await ctrl.page.waitForTimeout(Math.min(timeout, 5000));
      }
      await this.refreshNavigationState(ctrl);
      return { ok: true };
    });
  }

  getPickedElement(tabId?: string): PickedElement | null {
    if (tabId) {
      const ctrl = this.getTabOrThrow(tabId);
      return ctrl.lastPickedElement ?? null;
    }
    return this.lastPickedElement ?? null;
  }

  async shutdown(): Promise<void> {
    if (this.shuttingDown) return;
    this.shuttingDown = true;

    for (const tabId of Array.from(this.tabs.keys())) {
      await this.closeTab(tabId);
    }
    if (this.persistentContext) {
      await this.persistentContext.close().catch(() => {});
      this.persistentContext = null;
    }
    if (this.ephemeralBrowser) {
      await this.ephemeralBrowser.close().catch(() => {});
      this.ephemeralBrowser = null;
    }
  }
}
