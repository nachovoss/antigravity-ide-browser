import * as vscode from 'vscode';
import { BrowserTabPanel } from './browserTabPanel';
import {
  DaemonBridge,
  type ConsoleEntry,
  type NetworkEntry,
  type PickedElement,
  type TabState,
} from './daemonBridge';

export function activate(context: vscode.ExtensionContext): void {
  const bridge = new DaemonBridge();
  const panels = new Map<string, BrowserTabPanel>();

  function getPreferredColumn(): vscode.ViewColumn {
    if (panels.size > 0) return vscode.ViewColumn.Active;
    return vscode.window.activeTextEditor ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active;
  }

  function openPanelForTab(tab: TabState): BrowserTabPanel {
    const existing = panels.get(tab.id);
    if (existing) {
      existing.updateTab(tab);
      existing.reveal();
      return existing;
    }

    const panel = new BrowserTabPanel(
      tab,
      bridge,
      getPreferredColumn(),
      (closedId) => {
        panels.delete(closedId);
      },
      async (ephemeral) => {
        await openNewBrowserTab(undefined, ephemeral);
      },
    );
    panels.set(tab.id, panel);
    return panel;
  }

  async function openNewBrowserTab(url?: string, ephemeral = false): Promise<void> {
    try {
      const defaultUrl = vscode.workspace
        .getConfiguration('antigravityIdeBrowser')
        .get<string>('defaultUrl', 'http://localhost:3000');
      const targetUrl = url ?? defaultUrl;
      const tab = await bridge.openTab({ url: targetUrl, ephemeral });
      openPanelForTab(tab);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      void vscode.window.showErrorMessage(`IDE Browser failed to open tab: ${msg}`);
    }
  }

  bridge.on('daemon_event', (msg: { type: string; [key: string]: unknown }) => {
    const autoOpen = vscode.workspace
      .getConfiguration('antigravityIdeBrowser')
      .get<boolean>('autoOpenAgentTabs', true);

    switch (msg.type) {
      case 'init': {
        const tabs = (msg.tabs as TabState[]) || [];
        if (autoOpen) {
          for (const tab of tabs) {
            if (tab.ownerWindowId === bridge.windowId && !panels.has(tab.id)) {
              openPanelForTab(tab);
            }
          }
        }
        break;
      }
      case 'tab_created': {
        const tab = msg.tab as TabState | undefined;
        if (tab && autoOpen && tab.ownerWindowId === bridge.windowId) {
          openPanelForTab(tab);
        }
        break;
      }
      case 'tab_updated': {
        const tab = msg.tab as TabState | undefined;
        if (tab) {
          panels.get(tab.id)?.updateTab(tab);
        }
        break;
      }
      case 'tab_closed': {
        const tabId = msg.tabId as string | undefined;
        if (tabId) {
          panels.get(tabId)?.closeFromDaemon();
          panels.delete(tabId);
        }
        break;
      }
      case 'frame': {
        const tabId = msg.tabId as string | undefined;
        const data = msg.data as string | undefined;
        if (tabId && data) {
          panels.get(tabId)?.pushFrame(data);
        }
        break;
      }
      case 'agent_activity': {
        const tabId = msg.tabId as string | undefined;
        if (tabId) {
          panels.get(tabId)?.pushAgentActivity(Boolean(msg.busy), msg.action as string | undefined);
        }
        break;
      }
      case 'console': {
        const tabId = msg.tabId as string | undefined;
        const entry = msg.entry as ConsoleEntry | undefined;
        if (tabId && entry) {
          panels.get(tabId)?.pushConsole(entry);
        }
        break;
      }
      case 'console_history': {
        const tabId = msg.tabId as string | undefined;
        const entries = msg.entries as ConsoleEntry[] | undefined;
        if (tabId && entries) {
          panels.get(tabId)?.pushConsoleHistory(entries);
        }
        break;
      }
      case 'network': {
        const tabId = msg.tabId as string | undefined;
        const entry = msg.entry as NetworkEntry | undefined;
        if (tabId && entry) {
          panels.get(tabId)?.pushNetwork(entry);
        }
        break;
      }
      case 'network_history': {
        const tabId = msg.tabId as string | undefined;
        const entries = msg.entries as NetworkEntry[] | undefined;
        if (tabId && entries) {
          panels.get(tabId)?.pushNetworkHistory(entries);
        }
        break;
      }
      case 'element_picked': {
        const tabId = msg.tabId as string | undefined;
        const element = msg.element as PickedElement | undefined;
        if (tabId && element) {
          void panels.get(tabId)?.handlePickedElement(element);
        }
        break;
      }
    }
  });

  bridge.startBackgroundPolling();

  const statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  statusItem.text = '$(globe) Browser';
  statusItem.tooltip = 'Open an isolated IDE Browser tab';
  statusItem.command = 'antigravityIdeBrowser.newTab';
  statusItem.show();

  context.subscriptions.push(
    statusItem,
    vscode.window.onDidChangeWindowState((state) => {
      bridge.updateFocus(state.focused);
    }),
    { dispose: () => bridge.dispose() },
    vscode.commands.registerCommand('antigravityIdeBrowser.newTab', async () => {
      await openNewBrowserTab(undefined, false);
    }),
    vscode.commands.registerCommand('antigravityIdeBrowser.newEphemeralTab', async () => {
      await openNewBrowserTab(undefined, true);
    }),
    vscode.commands.registerCommand('antigravityIdeBrowser.openUrl', async () => {
      const url = await vscode.window.showInputBox({
        prompt: 'Enter URL to open in IDE Browser',
        value: 'http://localhost:3000',
        placeHolder: 'https://example.com or http://localhost:3000',
      });
      if (url !== undefined) {
        await openNewBrowserTab(url, false);
      }
    }),
  );
}

export function deactivate(): void {
  // Handled by context.subscriptions
}
