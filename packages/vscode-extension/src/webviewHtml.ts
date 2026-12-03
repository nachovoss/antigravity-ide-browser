import crypto from 'node:crypto';
import type { TabState } from './daemonBridge';

export function buildWebviewHtml(initialTab: TabState): string {
  const nonce = crypto.randomBytes(16).toString('hex');
  const initialJson = JSON.stringify(initialTab).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <title>IDE Browser</title>
  <style>
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: var(--vscode-editor-background, #1e1e1e);
      color: var(--vscode-foreground, #cccccc);
      font-family: var(--vscode-font-family, -apple-system, BlinkMacSystemFont, sans-serif);
      font-size: 12px;
    }
    .app {
      display: flex;
      flex-direction: column;
      width: 100%;
      height: 100%;
    }
    .toolbar {
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 5px 8px;
      background: var(--vscode-editorGroupHeader-tabsBackground, #252526);
      border-bottom: 1px solid var(--vscode-panel-border, #3c3c3c);
      flex-shrink: 0;
      min-height: 36px;
    }
    .icon-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      height: 26px;
      min-width: 26px;
      padding: 0 6px;
      border: 1px solid transparent;
      border-radius: 4px;
      background: transparent;
      color: var(--vscode-icon-foreground, #cccccc);
      cursor: pointer;
      font-size: 12px;
      white-space: nowrap;
    }
    .icon-btn:hover:not(:disabled) {
      background: var(--vscode-toolbar-hoverBackground, rgba(255,255,255,0.08));
    }
    .icon-btn:disabled {
      opacity: 0.35;
      cursor: default;
    }
    .icon-btn.active {
      background: var(--vscode-button-background, #0e639c);
      color: var(--vscode-button-foreground, #ffffff);
    }
    .mode-badge {
      padding: 2px 7px;
      border-radius: 10px;
      font-size: 11px;
      font-weight: 600;
      border: 1px solid var(--vscode-panel-border, #3c3c3c);
      background: var(--vscode-badge-background, #4d4d4d);
      color: var(--vscode-badge-foreground, #ffffff);
      flex-shrink: 0;
    }
    .mode-badge.ephemeral {
      background: #6b21a8;
      border-color: #9333ea;
      color: #ffffff;
    }
    .url-form {
      flex: 1;
      display: flex;
      min-width: 140px;
      position: relative;
    }
    .url-input {
      width: 100%;
      height: 26px;
      padding: 0 10px;
      border-radius: 4px;
      border: 1px solid var(--vscode-input-border, #3c3c3c);
      background: var(--vscode-input-background, #3c3c3c);
      color: var(--vscode-input-foreground, #cccccc);
      font-size: 12px;
      outline: none;
    }
    .url-input:focus {
      border-color: var(--vscode-focusBorder, #007fd4);
    }
    .agent-pill {
      display: none;
      align-items: center;
      gap: 5px;
      padding: 2px 8px;
      border-radius: 10px;
      background: rgba(14, 165, 233, 0.18);
      border: 1px solid rgba(56, 189, 248, 0.45);
      color: #7dd3fc;
      font-size: 11px;
      max-width: 210px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .agent-pill.visible {
      display: inline-flex;
    }
    .pulse-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #38bdf8;
      animation: pulse 1.1s infinite ease-in-out;
      flex-shrink: 0;
    }
    @keyframes pulse {
      0%, 100% { opacity: 0.4; transform: scale(0.85); }
      50% { opacity: 1; transform: scale(1.15); }
    }
    .viewport-select {
      height: 26px;
      padding: 0 6px;
      border-radius: 4px;
      border: 1px solid var(--vscode-dropdown-border, #3c3c3c);
      background: var(--vscode-dropdown-background, #3c3c3c);
      color: var(--vscode-dropdown-foreground, #cccccc);
      font-size: 11px;
      outline: none;
      cursor: pointer;
    }
    .err-count {
      display: none;
      padding: 0 5px;
      border-radius: 8px;
      background: var(--vscode-errorForeground, #f14c4c);
      color: #ffffff;
      font-size: 10px;
      font-weight: 700;
      line-height: 15px;
    }
    .err-count.visible { display: inline-block; }

    .loading-bar {
      height: 2px;
      width: 100%;
      background: transparent;
      overflow: hidden;
      flex-shrink: 0;
    }
    .loading-bar.active::after {
      content: '';
      display: block;
      width: 35%;
      height: 100%;
      background: var(--vscode-progressBar-background, #0e70c0);
      animation: indeterminate 1.2s infinite linear;
    }
    @keyframes indeterminate {
      0% { transform: translateX(-100%); }
      100% { transform: translateX(350%); }
    }

    .stage {
      flex: 1;
      min-height: 0;
      overflow: auto;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #141414;
      position: relative;
    }
    .stage.fit-mode {
      overflow: hidden;
      align-items: stretch;
      justify-content: stretch;
    }
    canvas#viewport {
      display: block;
      outline: none;
      background: #ffffff;
      box-shadow: 0 4px 20px rgba(0,0,0,0.45);
      cursor: default;
    }
    .stage.pick-active canvas#viewport {
      cursor: crosshair;
    }
    .empty-overlay {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 8px;
      color: var(--vscode-descriptionForeground, #8c8c8c);
      pointer-events: none;
    }
    .empty-overlay.hidden { display: none; }

    .drawer {
      display: none;
      flex-direction: column;
      height: 210px;
      min-height: 110px;
      max-height: 60vh;
      background: var(--vscode-panel-background, #1e1e1e);
      border-top: 1px solid var(--vscode-panel-border, #3c3c3c);
      flex-shrink: 0;
    }
    .drawer.open { display: flex; }
    .drawer-resizer {
      height: 4px;
      cursor: ns-resize;
      background: transparent;
      flex-shrink: 0;
    }
    .drawer-resizer:hover {
      background: var(--vscode-focusBorder, #007fd4);
    }
    .drawer-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 4px 8px;
      border-bottom: 1px solid var(--vscode-panel-border, #3c3c3c);
      background: var(--vscode-editorGroupHeader-tabsBackground, #252526);
      gap: 8px;
    }
    .drawer-tabs {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .drawer-tab {
      padding: 3px 8px;
      border-radius: 4px;
      border: none;
      background: transparent;
      color: var(--vscode-foreground, #cccccc);
      cursor: pointer;
      font-size: 11px;
      font-weight: 600;
      opacity: 0.7;
    }
    .drawer-tab.active {
      opacity: 1;
      background: var(--vscode-tab-activeBackground, #1e1e1e);
    }
    .drawer-controls {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .drawer-body {
      flex: 1;
      overflow: auto;
      font-family: var(--vscode-editor-font-family, Consolas, monospace);
      font-size: 11px;
      padding: 4px 0;
    }
    .log-row {
      display: flex;
      gap: 8px;
      padding: 3px 10px;
      border-bottom: 1px solid rgba(255,255,255,0.04);
      white-space: pre-wrap;
      word-break: break-word;
    }
    .log-row.error { background: rgba(241, 76, 76, 0.12); color: #f88070; }
    .log-row.warn { background: rgba(204, 167, 0, 0.12); color: #e5c07b; }
    .log-time { opacity: 0.55; flex-shrink: 0; }
    .log-level { text-transform: uppercase; width: 42px; flex-shrink: 0; font-weight: 600; }
    .net-table {
      width: 100%;
      border-collapse: collapse;
    }
    .net-table th, .net-table td {
      text-align: left;
      padding: 3px 8px;
      border-bottom: 1px solid rgba(255,255,255,0.05);
      max-width: 360px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .net-table tr.failed td {
      color: #f88070;
      background: rgba(241, 76, 76, 0.08);
    }
  </style>
</head>
<body>
  <div class="app">
    <div class="toolbar">
      <button id="btn-back" class="icon-btn" title="Back" disabled>&#x2190;</button>
      <button id="btn-forward" class="icon-btn" title="Forward" disabled>&#x2192;</button>
      <button id="btn-reload" class="icon-btn" title="Reload">&#x21BB;</button>
      <span id="mode-badge" class="mode-badge">Persistent</span>
      <form id="url-form" class="url-form">
        <input id="url-input" class="url-input" type="text" placeholder="Enter URL (e.g. http://localhost:3000)..." spellcheck="false" />
      </form>
      <span id="agent-pill" class="agent-pill" title="Agent is interacting with this tab">
        <span class="pulse-dot"></span>
        <span id="agent-action-text">Agent active</span>
      </span>
      <select id="viewport-select" class="viewport-select" title="Viewport preset">
        <option value="fit">Fit Tab</option>
        <option value="desktop">Desktop 1280×800</option>
        <option value="tablet">Tablet 768×1024</option>
        <option value="mobile">Mobile 390×844</option>
      </select>
      <button id="btn-pick" class="icon-btn" title="Pick Element for Agent">&#x2316; Pick</button>
      <button id="btn-devtools" class="icon-btn" title="Toggle Console &amp; Network">
        DevTools <span id="err-count" class="err-count">0</span>
      </button>
      <button id="btn-new-tab" class="icon-btn" title="New Persistent Tab">+ Tab</button>
      <button id="btn-new-ephemeral" class="icon-btn" title="New Ephemeral (Incognito) Tab">+ Incognito</button>
      <button id="btn-external" class="icon-btn" title="Open in External Browser">&#x2197;</button>
    </div>
    <div id="loading-bar" class="loading-bar"></div>

    <div id="stage" class="stage">
      <canvas id="viewport" tabindex="0"></canvas>
      <div id="empty-overlay" class="empty-overlay">
        <div>Connecting to IDE Browser stream...</div>
      </div>
    </div>

    <div id="drawer" class="drawer">
      <div id="drawer-resizer" class="drawer-resizer"></div>
      <div class="drawer-header">
        <div class="drawer-tabs">
          <button id="tab-console" class="drawer-tab active">Console</button>
          <button id="tab-network" class="drawer-tab">Network</button>
        </div>
        <div class="drawer-controls">
          <select id="drawer-filter" class="viewport-select">
            <option value="all">All</option>
            <option value="error">Errors</option>
            <option value="warn">Warnings</option>
            <option value="log">Logs</option>
          </select>
          <button id="btn-clear-drawer" class="icon-btn">Clear</button>
        </div>
      </div>
      <div id="drawer-body" class="drawer-body"></div>
    </div>
  </div>

  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    let tabState = ${initialJson};
    let activeDrawerTab = 'console';
    let drawerOpen = false;
    let consoleEntries = [];
    let networkEntries = new Map();
    let errorCount = 0;

    const btnBack = document.getElementById('btn-back');
    const btnForward = document.getElementById('btn-forward');
    const btnReload = document.getElementById('btn-reload');
    const modeBadge = document.getElementById('mode-badge');
    const urlForm = document.getElementById('url-form');
    const urlInput = document.getElementById('url-input');
    const agentPill = document.getElementById('agent-pill');
    const agentActionText = document.getElementById('agent-action-text');
    const viewportSelect = document.getElementById('viewport-select');
    const btnPick = document.getElementById('btn-pick');
    const btnDevtools = document.getElementById('btn-devtools');
    const errCountEl = document.getElementById('err-count');
    const btnNewTab = document.getElementById('btn-new-tab');
    const btnNewEphemeral = document.getElementById('btn-new-ephemeral');
    const btnExternal = document.getElementById('btn-external');
    const loadingBar = document.getElementById('loading-bar');
    const stage = document.getElementById('stage');
    const canvas = document.getElementById('viewport');
    const ctx = canvas.getContext('2d');
    const emptyOverlay = document.getElementById('empty-overlay');
    const drawer = document.getElementById('drawer');
    const drawerResizer = document.getElementById('drawer-resizer');
    const tabConsoleBtn = document.getElementById('tab-console');
    const tabNetworkBtn = document.getElementById('tab-network');
    const drawerFilter = document.getElementById('drawer-filter');
    const btnClearDrawer = document.getElementById('btn-clear-drawer');
    const drawerBody = document.getElementById('drawer-body');

    function syncToolbar() {
      btnBack.disabled = !tabState.canGoBack;
      btnForward.disabled = !tabState.canGoForward;
      modeBadge.textContent = tabState.ephemeral ? 'Incognito' : 'Persistent';
      modeBadge.classList.toggle('ephemeral', Boolean(tabState.ephemeral));

      if (document.activeElement !== urlInput) {
        urlInput.value = tabState.url === 'about:blank' ? '' : (tabState.url || '');
      }
      loadingBar.classList.toggle('active', Boolean(tabState.loading));
      btnPick.classList.toggle('active', Boolean(tabState.pickMode));
      stage.classList.toggle('pick-active', Boolean(tabState.pickMode));

      if (tabState.agentBusy) {
        agentPill.classList.add('visible');
        agentActionText.textContent = tabState.agentAction || 'Agent active';
      } else {
        agentPill.classList.remove('visible');
      }

      const preset = tabState.viewport?.preset || 'desktop';
      if (['fit', 'desktop', 'tablet', 'mobile'].includes(preset)) {
        viewportSelect.value = preset;
      }
      stage.classList.toggle('fit-mode', preset === 'fit');

      if (tabState.viewport) {
        if (canvas.width !== tabState.viewport.width) {
          canvas.width = tabState.viewport.width;
        }
        if (canvas.height !== tabState.viewport.height) {
          canvas.height = tabState.viewport.height;
        }
      }
    }

    function updateErrorBadge() {
      errCountEl.textContent = String(errorCount);
      errCountEl.classList.toggle('visible', errorCount > 0);
    }

    function renderDrawer() {
      if (!drawerOpen) return;
      const filterVal = drawerFilter.value;
      if (activeDrawerTab === 'console') {
        const filtered = consoleEntries.filter((e) => filterVal === 'all' || e.level === filterVal);
        drawerBody.innerHTML = filtered.slice(-250).map((e) => {
          const t = new Date(e.timestamp).toLocaleTimeString();
          const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          return '<div class="log-row ' + esc(e.level) + '">' +
            '<span class="log-time">' + esc(t) + '</span>' +
            '<span class="log-level">' + esc(e.level) + '</span>' +
            '<span>' + esc(e.text) + '</span>' +
          '</div>';
        }).join('') || '<div class="log-row"><span style="opacity:0.6">No console entries</span></div>';
      } else {
        const rows = Array.from(networkEntries.values()).filter((r) => filterVal !== 'failed' || r.failed);
        const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        drawerBody.innerHTML = '<table class="net-table"><thead><tr><th>Status</th><th>Method</th><th>Type</th><th>Duration</th><th>URL</th></tr></thead><tbody>' +
          (rows.slice(-250).map((r) => {
            const statusText = r.failed && !r.status ? (r.failureText || 'FAILED') : (r.status ?? '...');
            const dur = r.durationMs !== undefined ? r.durationMs + ' ms' : '-';
            return '<tr class="' + (r.failed ? 'failed' : '') + '">' +
              '<td>' + esc(statusText) + '</td>' +
              '<td>' + esc(r.method) + '</td>' +
              '<td>' + esc(r.resourceType) + '</td>' +
              '<td>' + esc(dur) + '</td>' +
              '<td title="' + esc(r.url) + '">' + esc(r.url) + '</td>' +
            '</tr>';
          }).join('') || '<tr><td colspan="5" style="opacity:0.6">No network requests</td></tr>') +
          '</tbody></table>';
      }
      drawerBody.scrollTop = drawerBody.scrollHeight;
    }

    function setDrawerTab(tab) {
      activeDrawerTab = tab;
      tabConsoleBtn.classList.toggle('active', tab === 'console');
      tabNetworkBtn.classList.toggle('active', tab === 'network');
      if (tab === 'console') {
        drawerFilter.innerHTML = '<option value="all">All</option><option value="error">Errors</option><option value="warn">Warnings</option><option value="log">Logs</option>';
      } else {
        drawerFilter.innerHTML = '<option value="all">All</option><option value="failed">Failed</option>';
      }
      renderDrawer();
    }

    urlForm.addEventListener('submit', (e) => {
      e.preventDefault();
      vscode.postMessage({ type: 'navigate', url: urlInput.value });
      canvas.focus();
    });

    btnBack.addEventListener('click', () => vscode.postMessage({ type: 'back' }));
    btnForward.addEventListener('click', () => vscode.postMessage({ type: 'forward' }));
    btnReload.addEventListener('click', () => vscode.postMessage({ type: 'reload' }));
    btnPick.addEventListener('click', () => {
      vscode.postMessage({ type: 'pick_mode', enabled: !tabState.pickMode });
    });
    btnNewTab.addEventListener('click', () => vscode.postMessage({ type: 'new_tab', ephemeral: false }));
    btnNewEphemeral.addEventListener('click', () => vscode.postMessage({ type: 'new_tab', ephemeral: true }));
    btnExternal.addEventListener('click', () => vscode.postMessage({ type: 'open_external', url: tabState.url }));

    btnDevtools.addEventListener('click', () => {
      drawerOpen = !drawerOpen;
      drawer.classList.toggle('open', drawerOpen);
      btnDevtools.classList.toggle('active', drawerOpen);
      if (drawerOpen) renderDrawer();
      scheduleFitResize();
    });

    tabConsoleBtn.addEventListener('click', () => setDrawerTab('console'));
    tabNetworkBtn.addEventListener('click', () => setDrawerTab('network'));
    drawerFilter.addEventListener('change', renderDrawer);
    btnClearDrawer.addEventListener('click', () => {
      if (activeDrawerTab === 'console') {
        consoleEntries = [];
        errorCount = 0;
        updateErrorBadge();
        vscode.postMessage({ type: 'clear_console' });
      } else {
        networkEntries.clear();
        vscode.postMessage({ type: 'clear_network' });
      }
      renderDrawer();
    });

    viewportSelect.addEventListener('change', () => {
      const preset = viewportSelect.value;
      if (preset === 'fit') {
        const rect = stage.getBoundingClientRect();
        vscode.postMessage({
          type: 'set_viewport',
          preset: 'fit',
          width: Math.max(320, Math.floor(rect.width)),
          height: Math.max(240, Math.floor(rect.height)),
        });
      } else {
        vscode.postMessage({ type: 'set_viewport', preset });
      }
    });

    let resizeTimer = null;
    function scheduleFitResize() {
      if ((tabState.viewport?.preset || 'desktop') !== 'fit') return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const rect = stage.getBoundingClientRect();
        if (rect.width >= 240 && rect.height >= 200) {
          vscode.postMessage({
            type: 'resize',
            width: Math.floor(rect.width),
            height: Math.floor(rect.height),
          });
        }
      }, 150);
    }

    const ro = new ResizeObserver(scheduleFitResize);
    ro.observe(stage);

    function getCanvasCoords(ev) {
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / (rect.width || 1);
      const scaleY = canvas.height / (rect.height || 1);
      return {
        x: Math.max(0, Math.min(canvas.width, Math.round((ev.clientX - rect.left) * scaleX))),
        y: Math.max(0, Math.min(canvas.height, Math.round((ev.clientY - rect.top) * scaleY))),
      };
    }

    function getModifiers(ev) {
      let m = 0;
      if (ev.altKey) m |= 1;
      if (ev.ctrlKey) m |= 2;
      if (ev.metaKey) m |= 4;
      if (ev.shiftKey) m |= 8;
      return m;
    }

    function mapButton(btn) {
      if (btn === 2) return 'right';
      if (btn === 1) return 'middle';
      return 'left';
    }

    let lastMoveSent = 0;
    canvas.addEventListener('mousemove', (ev) => {
      const now = performance.now();
      if (now - lastMoveSent < 16) return;
      lastMoveSent = now;
      const pt = getCanvasCoords(ev);
      vscode.postMessage({
        type: 'mouse',
        mouse: { type: 'mouseMoved', x: pt.x, y: pt.y, modifiers: getModifiers(ev) },
      });
    });

    canvas.addEventListener('mousedown', (ev) => {
      urlInput.blur();
      canvas.focus();
      const pt = getCanvasCoords(ev);
      vscode.postMessage({
        type: 'mouse',
        mouse: {
          type: 'mousePressed',
          x: pt.x,
          y: pt.y,
          button: mapButton(ev.button),
          clickCount: ev.detail || 1,
          modifiers: getModifiers(ev),
        },
      });
    });

    canvas.addEventListener('mouseup', (ev) => {
      const pt = getCanvasCoords(ev);
      vscode.postMessage({
        type: 'mouse',
        mouse: {
          type: 'mouseReleased',
          x: pt.x,
          y: pt.y,
          button: mapButton(ev.button),
          clickCount: 1,
          modifiers: getModifiers(ev),
        },
      });
    });

    canvas.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
    });

    canvas.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const pt = getCanvasCoords(ev);
      vscode.postMessage({
        type: 'mouse',
        mouse: {
          type: 'mouseWheel',
          x: pt.x,
          y: pt.y,
          deltaX: ev.deltaX,
          deltaY: ev.deltaY,
          modifiers: getModifiers(ev),
        },
      });
    }, { passive: false });

    canvas.addEventListener('keydown', (ev) => {
      const hasAccel = ev.ctrlKey || ev.metaKey;
      const lower = ev.key.toLowerCase();
      if (hasAccel && !ev.altKey && lower === 'v') {
        ev.preventDefault();
        ev.stopPropagation();
        vscode.postMessage({ type: 'request_paste' });
        return;
      }
      if (hasAccel && !ev.altKey && lower === 'c') {
        ev.preventDefault();
        ev.stopPropagation();
        vscode.postMessage({ type: 'request_copy' });
        return;
      }
      if (hasAccel && !ev.altKey && lower === 'x') {
        ev.preventDefault();
        ev.stopPropagation();
        vscode.postMessage({ type: 'request_cut' });
        return;
      }
      ev.preventDefault();
      vscode.postMessage({
        type: 'key',
        key: {
          type: 'keyDown',
          key: ev.key,
          code: ev.code,
          keyCode: ev.keyCode,
          modifiers: getModifiers(ev),
        },
      });
    });

    canvas.addEventListener('keyup', (ev) => {
      ev.preventDefault();
      vscode.postMessage({
        type: 'key',
        key: {
          type: 'keyUp',
          key: ev.key,
          code: ev.code,
          keyCode: ev.keyCode,
          modifiers: getModifiers(ev),
        },
      });
    });

    window.addEventListener('paste', (ev) => {
      if (document.activeElement === urlInput) {
        return;
      }
      const text = ev.clipboardData?.getData('text/plain');
      if (text) {
        ev.preventDefault();
        ev.stopPropagation();
        vscode.postMessage({ type: 'paste', text });
      }
    });

    let draggingDrawer = false;
    drawerResizer.addEventListener('mousedown', (ev) => {
      draggingDrawer = true;
      ev.preventDefault();
    });
    window.addEventListener('mousemove', (ev) => {
      if (!draggingDrawer) return;
      const newHeight = Math.max(110, Math.min(window.innerHeight * 0.65, window.innerHeight - ev.clientY));
      drawer.style.height = newHeight + 'px';
      scheduleFitResize();
    });
    window.addEventListener('mouseup', () => {
      draggingDrawer = false;
    });

    const frameImg = new Image();
    frameImg.onload = () => {
      if (canvas.width !== frameImg.naturalWidth || canvas.height !== frameImg.naturalHeight) {
        canvas.width = frameImg.naturalWidth;
        canvas.height = frameImg.naturalHeight;
      }
      ctx.drawImage(frameImg, 0, 0);
      emptyOverlay.classList.add('hidden');
    };

    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (!msg || !msg.type) return;

      switch (msg.type) {
        case 'tab_updated':
          tabState = msg.tab;
          syncToolbar();
          break;
        case 'frame':
          frameImg.src = 'data:image/jpeg;base64,' + msg.data;
          break;
        case 'agent_activity':
          tabState.agentBusy = Boolean(msg.busy);
          tabState.agentAction = msg.action;
          syncToolbar();
          break;
        case 'console_history':
          consoleEntries = msg.entries || [];
          errorCount = consoleEntries.filter((e) => e.level === 'error').length;
          updateErrorBadge();
          renderDrawer();
          break;
        case 'console':
          if (msg.entry) {
            consoleEntries.push(msg.entry);
            if (consoleEntries.length > 500) consoleEntries.shift();
            if (msg.entry.level === 'error') {
              errorCount += 1;
              updateErrorBadge();
            }
            renderDrawer();
          }
          break;
        case 'network_history':
          networkEntries = new Map();
          for (const r of (msg.entries || [])) {
            networkEntries.set(r.id, r);
          }
          renderDrawer();
          break;
        case 'network':
          if (msg.entry) {
            networkEntries.set(msg.entry.id, msg.entry);
            renderDrawer();
          }
          break;
      }
    });

    syncToolbar();
    vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
}
