import * as vscode from 'vscode';
import type { ConsoleEntry, DaemonBridge, NetworkEntry, PickedElement, TabState, ViewportPreset } from './daemonBridge';
import { buildWebviewHtml } from './webviewHtml';

interface WebviewIncomingMessage {
  type: string;
  url?: string;
  ephemeral?: boolean;
  enabled?: boolean;
  width?: number;
  height?: number;
  preset?: ViewportPreset;
  text?: string;
  mouse?: Record<string, unknown>;
  key?: Record<string, unknown>;
}

export class BrowserTabPanel {
  readonly tabId: string;
  private readonly panel: vscode.WebviewPanel;
  private readonly bridge: DaemonBridge;
  private closedByDaemon = false;
  private disposed = false;
  private subscribed = false;
  private webviewReady = false;
  private lastFrame?: string;

  constructor(
    tab: TabState,
    bridge: DaemonBridge,
    viewColumn: vscode.ViewColumn,
    private readonly onClosed: (tabId: string) => void,
    private readonly onRequestNewTab: (ephemeral: boolean) => Promise<void>,
  ) {
    this.tabId = tab.id;
    this.bridge = bridge;

    this.panel = vscode.window.createWebviewPanel(
      'antigravityIdeBrowser.tab',
      this.formatTitle(tab),
      { viewColumn, preserveFocus: false },
      {
        enableScripts: true,
        retainContextWhenHidden: true,
      },
    );

    this.panel.iconPath = new vscode.ThemeIcon(tab.ephemeral ? 'shield' : 'globe');
    this.panel.webview.html = buildWebviewHtml(tab);

    this.panel.onDidChangeViewState((e) => {
      if (e.webviewPanel.visible) {
        if (this.webviewReady) {
          this.ensureSubscribed();
        }
      } else {
        this.ensureUnsubscribed();
      }
    });

    this.panel.webview.onDidReceiveMessage((msg: WebviewIncomingMessage) => {
      void this.handleWebviewMessage(msg);
    });

    this.panel.onDidDispose(() => {
      this.disposed = true;
      this.ensureUnsubscribed();
      if (!this.closedByDaemon) {
        this.bridge.send({ type: 'close_tab', tabId: this.tabId });
      }
      this.onClosed(this.tabId);
    });
  }

  private formatTitle(tab: TabState): string {
    const base = (tab.title || tab.url || 'New Tab').trim();
    const short = base.length > 34 ? `${base.slice(0, 33)}…` : base;
    return tab.ephemeral ? `[Incognito] ${short}` : short;
  }

  private ensureSubscribed(): void {
    if (!this.subscribed && !this.disposed) {
      this.subscribed = true;
      if (this.lastFrame && this.webviewReady) {
        void this.panel.webview.postMessage({ type: 'frame', data: this.lastFrame });
      }
      this.bridge.subscribeTab(this.tabId);
    }
  }

  private ensureUnsubscribed(): void {
    if (this.subscribed) {
      this.subscribed = false;
      this.bridge.unsubscribeTab(this.tabId);
    }
  }

  private async handleWebviewMessage(msg: WebviewIncomingMessage): Promise<void> {
    switch (msg.type) {
      case 'ready':
        this.webviewReady = true;
        if (this.lastFrame) {
          void this.panel.webview.postMessage({ type: 'frame', data: this.lastFrame });
        }
        if (this.panel.visible) {
          this.subscribed = true;
          this.bridge.subscribeTab(this.tabId);
        }
        break;
      case 'navigate':
        if (typeof msg.url === 'string') {
          this.bridge.send({ type: 'navigate', tabId: this.tabId, url: msg.url });
        }
        break;
      case 'back':
        this.bridge.send({ type: 'back', tabId: this.tabId });
        break;
      case 'forward':
        this.bridge.send({ type: 'forward', tabId: this.tabId });
        break;
      case 'reload':
        this.bridge.send({ type: 'reload', tabId: this.tabId });
        break;
      case 'mouse':
        if (msg.mouse) {
          this.bridge.send({ type: 'mouse', tabId: this.tabId, mouse: msg.mouse });
        }
        break;
      case 'key':
        if (msg.key) {
          this.bridge.send({ type: 'key', tabId: this.tabId, key: msg.key });
        }
        break;
      case 'paste':
        if (typeof msg.text === 'string') {
          this.bridge.send({ type: 'paste', tabId: this.tabId, text: msg.text });
        }
        break;
      case 'request_paste': {
        const text = await vscode.env.clipboard.readText();
        if (text) {
          this.bridge.send({ type: 'paste', tabId: this.tabId, text });
        }
        break;
      }
      case 'request_copy':
        this.bridge.send({ type: 'copy', tabId: this.tabId });
        break;
      case 'request_cut':
        this.bridge.send({ type: 'cut', tabId: this.tabId });
        break;
      case 'resize':
        if (msg.width && msg.height) {
          this.bridge.send({ type: 'resize', tabId: this.tabId, width: msg.width, height: msg.height });
        }
        break;
      case 'set_viewport':
        this.bridge.send({
          type: 'set_viewport',
          tabId: this.tabId,
          preset: msg.preset,
          width: msg.width,
          height: msg.height,
        });
        break;
      case 'pick_mode':
        this.bridge.send({ type: 'pick_mode', tabId: this.tabId, enabled: Boolean(msg.enabled) });
        break;
      case 'new_tab':
        await this.onRequestNewTab(Boolean(msg.ephemeral));
        break;
      case 'open_external':
        if (typeof msg.url === 'string' && /^https?:\/\//i.test(msg.url)) {
          await vscode.env.openExternal(vscode.Uri.parse(msg.url));
        }
        break;
      case 'clear_console':
        this.bridge.send({ type: 'clear_console', tabId: this.tabId });
        break;
      case 'clear_network':
        this.bridge.send({ type: 'clear_network', tabId: this.tabId });
        break;
    }
  }

  reveal(): void {
    if (!this.disposed) {
      this.panel.reveal(undefined, false);
    }
  }

  updateTab(tab: TabState): void {
    if (this.disposed) return;
    this.panel.title = this.formatTitle(tab);
    void this.panel.webview.postMessage({ type: 'tab_updated', tab });
  }

  pushFrame(data: string): void {
    this.lastFrame = data;
    if (this.disposed || !this.panel.visible || !this.webviewReady) return;
    void this.panel.webview.postMessage({ type: 'frame', data });
  }

  pushAgentActivity(busy: boolean, action?: string): void {
    if (this.disposed) return;
    void this.panel.webview.postMessage({ type: 'agent_activity', busy, action });
  }

  pushConsole(entry: ConsoleEntry): void {
    if (this.disposed) return;
    void this.panel.webview.postMessage({ type: 'console', entry });
  }

  pushConsoleHistory(entries: ConsoleEntry[]): void {
    if (this.disposed) return;
    void this.panel.webview.postMessage({ type: 'console_history', entries });
  }

  pushNetwork(entry: NetworkEntry): void {
    if (this.disposed) return;
    void this.panel.webview.postMessage({ type: 'network', entry });
  }

  pushNetworkHistory(entries: NetworkEntry[]): void {
    if (this.disposed) return;
    void this.panel.webview.postMessage({ type: 'network_history', entries });
  }

  async handlePickedElement(element: PickedElement): Promise<void> {
    const snippet = [
      `Picked element from IDE Browser (${element.url}):`,
      `- Selector: \`${element.cssSelector}\``,
      `- Tag: \`<${element.tagName}>\`${element.role ? ` (role="${element.role}")` : ''}`,
      element.text ? `- Text: ${element.text}` : undefined,
      `- HTML: \`${element.outerHTML.slice(0, 300)}\``,
    ]
      .filter(Boolean)
      .join('\n');

    await vscode.env.clipboard.writeText(snippet);
    void vscode.window.showInformationMessage(
      `Picked <${element.tagName}> (${element.cssSelector}) — copied to clipboard and ready for the agent.`,
    );
  }

  closeFromDaemon(): void {
    if (this.disposed) return;
    this.closedByDaemon = true;
    this.panel.dispose();
  }
}
