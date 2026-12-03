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

  const statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
  const updateStatusBar = () => {
    statusItem.text = panels.size > 0 ? `$(globe) Browser (${panels.size})` : '$(globe) Browser';
  };
  statusItem.tooltip = 'Select or manage IDE Browser tabs (Ctrl+Alt+B)';
  statusItem.command = 'antigravityIdeBrowser.selectTab';
  updateStatusBar();
  statusItem.show();

  class BrowserTabTreeItem extends vscode.TreeItem {
    constructor(readonly tab: TabState) {
      super(tab.title || 'New Tab', vscode.TreeItemCollapsibleState.None);
      this.description = tab.url === 'about:blank' ? '' : tab.url;
      this.tooltip = `${tab.title || 'New Tab'}\n${tab.url}${tab.ephemeral ? ' (Incognito)' : ''}`;
      this.iconPath = new vscode.ThemeIcon(tab.ephemeral ? 'shield' : 'globe');
      this.contextValue = 'browserTab';
      this.command = {
        command: 'antigravityIdeBrowser.focusTreeTab',
        title: 'Focus Browser Tab',
        arguments: [tab],
      };
    }
  }

  class BrowserTabsTreeProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
    private readonly emitter = new vscode.EventEmitter<void>();
    readonly onDidChangeTreeData = this.emitter.event;

    refresh(): void {
      this.emitter.fire();
    }

    getTreeItem(element: vscode.TreeItem): vscode.TreeItem {
      return element;
    }

    async getChildren(): Promise<vscode.TreeItem[]> {
      const tabs = await bridge.listTabs();
      if (tabs.length === 0) {
        const empty = new vscode.TreeItem('Open a new IDE Browser tab', vscode.TreeItemCollapsibleState.None);
        empty.iconPath = new vscode.ThemeIcon('add');
        empty.command = {
          command: 'antigravityIdeBrowser.newTab',
          title: 'New Tab',
        };
        return [empty];
      }
      return tabs.map((tab) => new BrowserTabTreeItem(tab));
    }
  }

  const treeProvider = new BrowserTabsTreeProvider();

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
        updateStatusBar();
      },
      async (ephemeral) => {
        await openNewBrowserTab(undefined, ephemeral);
      },
    );
    panels.set(tab.id, panel);
    updateStatusBar();
    return panel;
  }

  interface TabQuickPickItem extends vscode.QuickPickItem {
    action: 'select' | 'new' | 'new-ephemeral' | 'open-url';
    tab?: TabState;
  }

  async function showTabPicker(): Promise<void> {
    const quickPick = vscode.window.createQuickPick<TabQuickPickItem>();
    quickPick.placeholder = 'Select a browser tab';
    quickPick.matchOnDescription = true;

    const closeTabBtn: vscode.QuickInputButton = {
      iconPath: new vscode.ThemeIcon('close'),
      tooltip: 'Close Tab',
    };
    const closeAllBtn: vscode.QuickInputButton = {
      iconPath: new vscode.ThemeIcon('close-all'),
      tooltip: 'Close All Browser Tabs',
    };

    const loadItems = async () => {
      const tabs = await bridge.listTabs();
      quickPick.buttons = tabs.length > 0 ? [closeAllBtn] : [];

      const tabItems: TabQuickPickItem[] = tabs.map((tab) => {
        const icon = tab.ephemeral ? '$(shield)' : '$(globe)';
        const inThisWindow = panels.has(tab.id);
        return {
          label: `${icon} ${tab.title || 'New Tab'}`,
          description: tab.url === 'about:blank' ? '' : tab.url,
          detail: !inThisWindow && tab.ownerWindowId && tab.ownerWindowId !== bridge.windowId ? 'Open in another window' : undefined,
          buttons: [closeTabBtn],
          action: 'select',
          tab,
        };
      });

      const items: TabQuickPickItem[] = [...tabItems];
      if (tabItems.length > 0) {
        items.push({ label: '', kind: vscode.QuickPickItemKind.Separator, action: 'new' });
      }
      items.push(
        { label: '$(add) New IDE Browser Tab', action: 'new' },
        { label: '$(shield) New Ephemeral (Incognito) Tab', action: 'new-ephemeral' },
        { label: '$(link-external) Open URL...', action: 'open-url' },
      );
      quickPick.items = items;
    };

    await loadItems();

    quickPick.onDidTriggerItemButton(async (e) => {
      if (e.item.tab) {
        await bridge.closeTab(e.item.tab.id);
        panels.get(e.item.tab.id)?.closeFromDaemon();
        panels.delete(e.item.tab.id);
        updateStatusBar();
        await loadItems();
      }
    });

    quickPick.onDidTriggerButton(async (btn) => {
      if (btn === closeAllBtn) {
        const tabs = await bridge.listTabs();
        for (const t of tabs) {
          await bridge.closeTab(t.id);
          panels.get(t.id)?.closeFromDaemon();
          panels.delete(t.id);
        }
        updateStatusBar();
        quickPick.hide();
      }
    });

    quickPick.onDidAccept(async () => {
      const picked = quickPick.selectedItems[0];
      quickPick.hide();
      if (!picked) return;

      if (picked.action === 'select' && picked.tab) {
        await bridge.ensureRunningAndConnected();
        openPanelForTab(picked.tab);
      } else if (picked.action === 'new') {
        await openNewBrowserTab(undefined, false);
      } else if (picked.action === 'new-ephemeral') {
        await openNewBrowserTab(undefined, true);
      } else if (picked.action === 'open-url') {
        await vscode.commands.executeCommand('antigravityIdeBrowser.openUrl');
      }
    });

    quickPick.onDidHide(() => quickPick.dispose());
    quickPick.show();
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
        treeProvider.refresh();
        break;
      }
      case 'tab_created': {
        const tab = msg.tab as TabState | undefined;
        if (tab && autoOpen && tab.ownerWindowId === bridge.windowId) {
          openPanelForTab(tab);
        }
        treeProvider.refresh();
        break;
      }
      case 'tab_updated': {
        const tab = msg.tab as TabState | undefined;
        if (tab) {
          panels.get(tab.id)?.updateTab(tab);
        }
        treeProvider.refresh();
        break;
      }
      case 'tab_closed': {
        const tabId = msg.tabId as string | undefined;
        if (tabId) {
          panels.get(tabId)?.closeFromDaemon();
          panels.delete(tabId);
          updateStatusBar();
        }
        treeProvider.refresh();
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
      case 'clipboard_write': {
        const text = msg.text as string | undefined;
        if (typeof text === 'string' && text.length > 0) {
          void vscode.env.clipboard.writeText(text);
        }
        break;
      }
    }
  });

  bridge.startBackgroundPolling();

  context.subscriptions.push(
    statusItem,
    vscode.window.registerTreeDataProvider('antigravityIdeBrowser.tabsView', treeProvider),
    vscode.window.onDidChangeWindowState((state) => {
      bridge.updateFocus(state.focused);
    }),
    { dispose: () => bridge.dispose() },
    vscode.commands.registerCommand('antigravityIdeBrowser.selectTab', async () => {
      await showTabPicker();
    }),
    vscode.commands.registerCommand('antigravityIdeBrowser.focusTreeTab', async (tab?: TabState) => {
      if (tab) {
        await bridge.ensureRunningAndConnected();
        openPanelForTab(tab);
      }
    }),
    vscode.commands.registerCommand('antigravityIdeBrowser.closeTreeTab', async (item?: BrowserTabTreeItem) => {
      if (item?.tab) {
        await bridge.closeTab(item.tab.id);
        panels.get(item.tab.id)?.closeFromDaemon();
        panels.delete(item.tab.id);
        updateStatusBar();
        treeProvider.refresh();
      }
    }),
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
