import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const outDir = path.join(repoRoot, 'docs', 'assets');
const logoSvgPath = path.join(repoRoot, 'plugin', 'assets', 'logo.svg');

fs.mkdirSync(outDir, { recursive: true });

async function launchBrowser() {
  const args = ['--disable-blink-features=AutomationControlled'];
  for (const opts of [{ headless: true, args }, { headless: true, channel: 'chrome', args }, { headless: true, channel: 'msedge', args }]) {
    try {
      return await chromium.launch(opts);
    } catch {
      // try next
    }
  }
  throw new Error('Could not launch Chromium, Chrome, or Edge via Playwright.');
}

async function captureLiveHeroPage(browser) {
  const ctx = await browser.newContext({
    viewport: { width: 1140, height: 1020 },
    locale: 'en-US',
    deviceScaleFactor: 2,
  });
  const page = await ctx.newPage();
  try {
    await page.goto('https://neurothread.ai/', { waitUntil: 'domcontentloaded', timeout: 12000 });
    await page.waitForTimeout(1800);
    await page.evaluate(() => {
      const candidates = Array.from(document.querySelectorAll('section, aside, div, [role="region"], [role="dialog"]'));
      for (const el of candidates) {
        const text = (el.textContent || '').toLowerCase();
        const style = window.getComputedStyle(el);
        if (
          (style.position === 'fixed' || style.position === 'sticky') &&
          (text.includes('cookie') || text.includes('galetes') || text.includes('consent'))
        ) {
          el.remove();
        }
      }
    });
    const buf = await page.screenshot({ type: 'png' });
    return `data:image/png;base64,${buf.toString('base64')}`;
  } catch {
    return null;
  } finally {
    await ctx.close();
  }
}

function baseCss() {
  return `
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%; height: 100%;
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Inter, sans-serif;
      background: #181818; color: #cccccc;
      overflow: hidden;
      -webkit-font-smoothing: antialiased;
    }
    .ide {
      display: flex; flex-direction: column; width: 100%; height: 100%;
      border: 1px solid #2b2b2b;
    }
    .titlebar {
      height: 32px; background: #181818; border-bottom: 1px solid #2b2b2b;
      display: flex; align-items: center; justify-content: space-between;
      padding: 0 12px; font-size: 12px; color: #9d9d9d;
    }
    .titlebar-left { display: flex; align-items: center; gap: 14px; }
    .app-mark {
      width: 16px; height: 16px; border-radius: 4px; background: linear-gradient(135deg, #38bdf8, #818cf8);
      display: flex; align-items: center; justify-content: center; color: #0b1120; font-weight: 800; font-size: 10px;
    }
    .menu-items { display: flex; gap: 12px; font-size: 11.5px; color: #b0b0b0; }
    .titlebar-center { color: #cccccc; font-weight: 500; font-size: 12px; }
    .titlebar-right { display: flex; align-items: center; gap: 14px; font-size: 11px; color: #8c8c8c; }
    .win-btns { display: flex; gap: 12px; font-size: 12px; }
    .workspace {
      flex: 1; min-height: 0; display: flex; background: #1e1e1e;
    }
    .activity-bar {
      width: 46px; background: #181818; border-right: 1px solid #2b2b2b;
      display: flex; flex-direction: column; align-items: center; padding-top: 8px; gap: 6px;
      flex-shrink: 0;
    }
    .act-icon {
      width: 46px; height: 42px; display: flex; align-items: center; justify-content: center;
      color: #858585; position: relative;
    }
    .act-icon.active { color: #ffffff; }
    .act-icon.active::before {
      content: ''; position: absolute; left: 0; top: 6px; bottom: 6px; width: 2px; background: #38bdf8;
    }
    .act-icon svg { width: 20px; height: 20px; }
    .sidebar {
      width: 224px; background: #181818; border-right: 1px solid #2b2b2b;
      display: flex; flex-direction: column; flex-shrink: 0;
    }
    .sidebar-header {
      height: 34px; padding: 0 12px; display: flex; align-items: center; justify-content: space-between;
      font-size: 11px; font-weight: 600; letter-spacing: 0.05em; color: #bbbbbb; text-transform: uppercase;
      border-bottom: 1px solid #252526;
    }
    .sidebar-actions { display: flex; gap: 8px; color: #cccccc; font-size: 13px; }
    .tree-list { padding: 6px 0; font-size: 12px; }
    .tree-item {
      display: flex; align-items: center; gap: 7px; padding: 4px 12px; color: #cccccc; white-space: nowrap;
      overflow: hidden; text-overflow: ellipsis;
    }
    .tree-item.selected { background: #2a2d2e; color: #ffffff; }
    .tree-item.indent-1 { padding-left: 24px; }
    .tree-item.indent-2 { padding-left: 36px; }
    .tree-sub { font-size: 11px; color: #7e8591; margin-left: auto; }
    .editor-col {
      flex: 1; min-width: 0; display: flex; flex-direction: column; background: #1e1e1e; position: relative;
    }
    .editor-tabs {
      height: 35px; background: #181818; border-bottom: 1px solid #2b2b2b;
      display: flex; align-items: center; justify-content: space-between;
    }
    .tabs-left { display: flex; height: 100%; overflow: hidden; }
    .editor-tab {
      height: 100%; display: flex; align-items: center; gap: 7px; padding: 0 12px;
      font-size: 12px; color: #9d9d9d; border-right: 1px solid #2b2b2b; background: #181818;
      white-space: nowrap;
    }
    .editor-tab.active {
      background: #1e1e1e; color: #ffffff; border-top: 2px solid #38bdf8;
    }
    .tabs-right { display: flex; align-items: center; gap: 10px; padding-right: 12px; color: #9d9d9d; font-size: 13px; }
    .browser-toolbar {
      display: flex; align-items: center; gap: 5px; padding: 5px 8px;
      background: #252526; border-bottom: 1px solid #3c3c3c; min-height: 36px;
    }
    .tb-btn {
      height: 24px; min-width: 24px; padding: 0 6px; border-radius: 4px;
      display: inline-flex; align-items: center; justify-content: center; gap: 4px;
      font-size: 11.5px; color: #cccccc; background: transparent; border: 1px solid transparent;
      white-space: nowrap;
    }
    .tb-btn.disabled { opacity: 0.35; }
    .tb-btn.active { background: #0e639c; color: #ffffff; border-color: #1177bb; }
    .mode-badge {
      padding: 2px 7px; border-radius: 10px; font-size: 10.5px; font-weight: 600;
      background: #3f3f46; color: #f4f4f5; border: 1px solid #52525b; flex-shrink: 0;
    }
    .mode-badge.ephemeral { background: #6b21a8; border-color: #9333ea; color: #ffffff; }
    .url-bar {
      flex: 1; height: 25px; background: #313131; border: 1px solid #3c3c3c; border-radius: 4px;
      padding: 0 10px; display: flex; align-items: center; color: #e4e4e7; font-size: 12px;
      overflow: hidden; white-space: nowrap; text-overflow: ellipsis;
    }
    .agent-pill {
      display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: 10px;
      background: rgba(14, 165, 233, 0.18); border: 1px solid rgba(56, 189, 248, 0.45);
      color: #7dd3fc; font-size: 11px; font-weight: 500; white-space: nowrap;
    }
    .pulse-dot { width: 7px; height: 7px; border-radius: 50%; background: #38bdf8; }
    .vp-select {
      height: 24px; padding: 0 8px; border-radius: 4px; background: #313131;
      border: 1px solid #3c3c3c; color: #d4d4d8; font-size: 11px; display: inline-flex; align-items: center; gap: 5px;
    }
    .err-badge {
      padding: 0 5px; border-radius: 8px; background: #f14c4c; color: #ffffff; font-size: 10px; font-weight: 700;
      line-height: 15px;
    }
    .stage {
      flex: 1; min-height: 0; background: #141414; display: flex; align-items: center; justify-content: center;
      position: relative; overflow: hidden; padding: 10px;
    }
    .chat-pane {
      width: 320px; background: #181818; border-left: 1px solid #2b2b2b;
      display: flex; flex-direction: column; flex-shrink: 0;
    }
    .chat-header {
      height: 35px; padding: 0 12px; border-bottom: 1px solid #2b2b2b;
      display: flex; align-items: center; justify-content: space-between; font-size: 12px; font-weight: 600; color: #e4e4e7;
    }
    .chat-body {
      flex: 1; padding: 12px; display: flex; flex-direction: column; gap: 10px; overflow: hidden; font-size: 12px;
    }
    .msg-user {
      align-self: flex-end; background: #26262a; border: 1px solid #38383f; color: #f4f4f5;
      padding: 7px 10px; border-radius: 8px; max-width: 92%; font-size: 11.5px;
    }
    .msg-agent {
      color: #d4d4d8; line-height: 1.45; font-size: 11.5px; display: flex; flex-direction: column; gap: 7px;
    }
    .tool-chip {
      background: #20232a; border: 1px solid #2f3542; border-radius: 6px; padding: 6px 8px;
      font-family: Consolas, 'Cascadia Code', monospace; font-size: 10.8px; color: #9cdcfe;
      display: flex; align-items: center; justify-content: space-between;
    }
    .tool-ok { color: #4ade80; font-weight: 700; }
    .chat-input {
      margin: 10px; padding: 8px 10px; border-radius: 8px; background: #222226; border: 1px solid #38383f;
      color: #8c8c8c; font-size: 11.5px; display: flex; justify-content: space-between; align-items: center;
    }
    .statusbar {
      height: 22px; background: #181818; border-top: 1px solid #2b2b2b;
      display: flex; align-items: center; justify-content: space-between; padding: 0 10px;
      font-size: 11px; color: #9d9d9d;
    }
    .status-right { display: flex; align-items: center; gap: 12px; }
    .status-browser { color: #7dd3fc; font-weight: 500; }
  `;
}

function activityBarHtml(activeIndex = 0) {
  const icons = [
    // Explorer
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`,
    // Search
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`,
    // Git
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="6" cy="6" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="M6 8.5v7M18 8.5c0 4.5-12 3.5-12 7"/></svg>`,
    // Extensions
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/></svg>`,
    // Globe (IDE Browser)
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/><path d="M4.8 7.5h14.4"/><path d="M4.8 16.5h14.4"/></svg>`,
  ];
  return `<div class="activity-bar">
    ${icons.map((svg, idx) => `<div class="act-icon ${idx === activeIndex ? 'active' : ''}">${svg}</div>`).join('')}
  </div>`;
}

function buildHeroHtml(liveImgUrl) {
  const pageContent = liveImgUrl
    ? `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;background:#111318;border-radius:4px;border:1px solid #2b2b2b;overflow:hidden;">
         <img src="${liveImgUrl}" style="width:100%;height:100%;object-fit:contain;object-position:top center;" />
       </div>`
    : `<div style="width:100%;height:100%;background:radial-gradient(circle at 30% 20%, #1e293b, #090d16);border-radius:4px;border:1px solid #2b2b2b;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#f8fafc;padding:32px;text-align:center;">
         <div style="font-size:12px;color:#38bdf8;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;margin-bottom:10px;">Live Isolated Chromium</div>
         <div style="font-size:34px;font-weight:800;letter-spacing:-0.02em;margin-bottom:12px;">Branch your thoughts. Multiply results.</div>
         <div style="font-size:15px;color:#94a3b8;max-width:520px;">Compare AI models side by side in an infinite reasoning canvas directly inside your IDE tab.</div>
       </div>`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${baseCss()}</style></head><body>
  <div class="ide">
    <div class="titlebar">
      <div class="titlebar-left">
        <div class="app-mark">A</div>
        <div class="menu-items"><span>File</span><span>Edit</span><span>Selection</span><span>View</span><span>Go</span><span>Run</span><span>Terminal</span></div>
      </div>
      <div class="titlebar-center">antigravity-ide-browser — Antigravity IDE</div>
      <div class="titlebar-right"><span>Ctrl+Alt+B</span><div class="win-btns"><span>—</span><span>□</span><span>×</span></div></div>
    </div>
    <div class="workspace">
      ${activityBarHtml(0)}
      <div class="sidebar">
        <div class="sidebar-header"><span>Explorer</span><span class="sidebar-actions">···</span></div>
        <div class="tree-list">
          <div class="tree-item" style="font-weight:600;color:#e4e4e7;">▾ ANTIGRAVITY-IDE-BROWSER</div>
          <div class="tree-item indent-1">▾ packages</div>
          <div class="tree-item indent-2">▸ daemon</div>
          <div class="tree-item indent-2">▸ mcp-server</div>
          <div class="tree-item indent-2 selected">▾ vscode-extension</div>
          <div class="tree-item indent-2" style="padding-left:48px;">TS extension.ts</div>
          <div class="tree-item indent-2" style="padding-left:48px;">TS browserTabPanel.ts</div>
          <div class="tree-item indent-1">▾ plugin</div>
          <div class="tree-item indent-2">{} plugin.json</div>
          <div class="tree-item indent-2">M↓ SKILL.md</div>
          <div class="tree-item indent-1">▸ scripts</div>
          <div class="tree-item indent-1">{} package.json</div>
          <div class="tree-item indent-1">M↓ README.md</div>
        </div>
      </div>
      <div class="editor-col">
        <div class="editor-tabs">
          <div class="tabs-left">
            <div class="editor-tab"><span style="color:#3178c6;font-weight:700;">TS</span> extension.ts</div>
            <div class="editor-tab active"><span style="color:#38bdf8;">🌐</span> Neurothread — Infinite AI canvas <span style="opacity:0.6;margin-left:4px;">×</span></div>
          </div>
          <div class="tabs-right"><span title="Select Browser Tab">🌐</span><span>◫</span><span>···</span></div>
        </div>
        <div class="browser-toolbar">
          <span class="tb-btn">←</span>
          <span class="tb-btn disabled">→</span>
          <span class="tb-btn">↻</span>
          <span class="mode-badge">Persistent</span>
          <div class="url-bar">https://neurothread.ai/</div>
          <span class="agent-pill"><span class="pulse-dot"></span> Reading snapshot</span>
          <span class="vp-select">Desktop 1280×800 ▾</span>
          <span class="tb-btn">⌖ Pick</span>
          <span class="tb-btn">DevTools</span>
          <span class="tb-btn">+ Tab</span>
          <span class="tb-btn">+ Incognito</span>
          <span class="tb-btn">↗</span>
        </div>
        <div class="stage">${pageContent}</div>
      </div>
      <div class="chat-pane">
        <div class="chat-header"><span>Agent · ide-browser</span><span style="color:#8c8c8c;">+ ◫</span></div>
        <div class="chat-body">
          <div class="msg-user">Open neurothread.ai inside the IDE and verify the landing page &amp; console.</div>
          <div class="msg-agent">
            <div>Opening <code>https://neurothread.ai</code> in an isolated IDE browser tab (leaving your personal Chrome untouched):</div>
            <div class="tool-chip"><span>browser_open_tab(url)</span><span class="tool-ok">✓ tab</span></div>
            <div class="tool-chip"><span>browser_snapshot()</span><span class="tool-ok">27 refs</span></div>
            <div class="tool-chip"><span>browser_get_console_logs()</span><span class="tool-ok">0 errors</span></div>
            <div style="background:#20232a;border-left:2px solid #38bdf8;padding:8px 10px;border-radius:4px;color:#e4e4e7;">
              Landing page rendered cleanly at <strong>1280×800</strong> with 27 interactive refs and zero console errors.
            </div>
          </div>
        </div>
        <div style="margin-top:auto;">
          <div class="chat-input"><span>Ask anything, @ to mention...</span><span style="color:#38bdf8;">➤</span></div>
        </div>
      </div>
    </div>
    <div class="statusbar">
      <div>main* &nbsp; 0 ⚠ 0</div>
      <div class="status-right"><span class="status-browser">🌐 Browser (1)</span><span>TypeScript</span><span>Ln 42, Col 18</span></div>
    </div>
  </div>
  </body></html>`;
}

function buildDevtoolsPickHtml() {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${baseCss()}
    .dash-wrap {
      width: 100%; height: 100%; background: #0b1120; border: 1px solid #1e293b; border-radius: 6px;
      padding: 20px 26px; color: #e2e8f0; display: flex; flex-direction: column; gap: 16px; position: relative;
      overflow: hidden;
    }
    .dash-nav { display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #1e293b; padding-bottom: 12px; }
    .dash-brand { font-size: 16px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
    .dash-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; }
    .dash-card {
      background: #111827; border: 1px solid #1f2937; border-radius: 8px; padding: 14px;
      display: flex; flex-direction: column; gap: 6px;
    }
    .dash-kpi { font-size: 24px; font-weight: 700; color: #f8fafc; }
    .dash-label { font-size: 11.5px; color: #94a3b8; }
    .dash-table {
      background: #111827; border: 1px solid #1f2937; border-radius: 8px; padding: 14px; flex: 1;
      display: flex; flex-direction: column; justify-content: space-between;
    }
    .cta-wrap { position: relative; display: inline-flex; }
    .cta-btn {
      background: #2563eb; color: #ffffff; border: none; border-radius: 6px; padding: 9px 18px;
      font-size: 13px; font-weight: 600;
    }
    .picker-box {
      position: absolute; inset: -3px; border: 2px solid #38bdf8; background: rgba(56, 189, 248, 0.22);
      border-radius: 7px; pointer-events: none;
    }
    .picker-badge {
      position: absolute; top: -22px; right: -2px; background: #2563eb; color: #ffffff;
      font-family: Consolas, monospace; font-size: 11px; padding: 2px 7px; border-radius: 3px; white-space: nowrap;
      box-shadow: 0 2px 8px rgba(0,0,0,0.4);
    }
    .drawer {
      height: 235px; background: #1e1e1e; border-top: 1px solid #3c3c3c;
      display: flex; flex-direction: column; flex-shrink: 0;
    }
    .drawer-head {
      height: 30px; background: #252526; border-bottom: 1px solid #3c3c3c;
      display: flex; align-items: center; justify-content: space-between; padding: 0 10px;
    }
    .drawer-tabs { display: flex; gap: 8px; }
    .d-tab { font-size: 11.5px; padding: 3px 8px; border-radius: 4px; color: #9d9d9d; font-weight: 600; }
    .d-tab.active { background: #1e1e1e; color: #ffffff; }
    .drawer-split { flex: 1; display: grid; grid-template-columns: 1fr 1fr; min-height: 0; }
    .drawer-col { overflow: hidden; border-right: 1px solid #2b2b2b; font-family: Consolas, monospace; font-size: 11px; }
    .drawer-col:last-child { border-right: none; }
    .col-subhead { padding: 4px 10px; background: #202022; border-bottom: 1px solid #2b2b2b; color: #9ca3af; font-family: 'Segoe UI', sans-serif; font-size: 10.5px; font-weight: 600; text-transform: uppercase; }
    .log-line { padding: 5px 10px; border-bottom: 1px solid rgba(255,255,255,0.04); display: flex; gap: 8px; }
    .log-line.err { background: rgba(241, 76, 76, 0.14); color: #fca5a5; }
    .log-line.warn { background: rgba(234, 179, 8, 0.12); color: #fde047; }
    .net-row { display: grid; grid-template-columns: 52px 54px 66px 1fr; gap: 8px; padding: 5px 10px; border-bottom: 1px solid rgba(255,255,255,0.04); }
    .net-row.fail { background: rgba(241, 76, 76, 0.14); color: #fca5a5; }
    .toast {
      position: absolute; right: 24px; bottom: 24px; background: #252526; border: 1px solid #3c3c3c;
      border-left: 3px solid #38bdf8; border-radius: 6px; padding: 10px 14px; color: #f4f4f5;
      font-size: 12px; box-shadow: 0 10px 30px rgba(0,0,0,0.55); max-width: 440px;
      display: flex; align-items: center; gap: 10px; z-index: 10;
    }
  </style></head><body>
  <div class="ide">
    <div class="titlebar">
      <div class="titlebar-left"><div class="app-mark">A</div><div class="menu-items"><span>File</span><span>Edit</span><span>View</span><span>Run</span><span>Terminal</span></div></div>
      <div class="titlebar-center">my-saas-app — Antigravity IDE</div>
      <div class="titlebar-right"><span>Pick Element + DevTools</span></div>
    </div>
    <div class="workspace">
      ${activityBarHtml(4)}
      <div class="editor-col">
        <div class="editor-tabs">
          <div class="tabs-left">
            <div class="editor-tab"><span style="color:#61dafb;">TSX</span> PublishButton.tsx</div>
            <div class="editor-tab active"><span style="color:#38bdf8;">🌐</span> Analytics · Local Dev <span style="opacity:0.6;margin-left:4px;">×</span></div>
          </div>
          <div class="tabs-right"><span>🌐</span><span>◫</span><span>···</span></div>
        </div>
        <div class="browser-toolbar">
          <span class="tb-btn">←</span>
          <span class="tb-btn">→</span>
          <span class="tb-btn">↻</span>
          <span class="mode-badge">Persistent</span>
          <div class="url-bar">http://localhost:3000/dashboard</div>
          <span class="vp-select">Desktop 1280×800 ▾</span>
          <span class="tb-btn active">⌖ Pick</span>
          <span class="tb-btn active">DevTools <span class="err-badge">2</span></span>
          <span class="tb-btn">+ Tab</span>
          <span class="tb-btn">+ Incognito</span>
          <span class="tb-btn">↗</span>
        </div>
        <div class="stage" style="padding:14px;">
          <div class="dash-wrap">
            <div class="dash-nav">
              <div class="dash-brand"><span style="color:#38bdf8;">◆</span> PulseMetrics Dev</div>
              <div class="cta-wrap">
                <button class="cta-btn">Publish Release</button>
                <div class="picker-box"><div class="picker-badge">button#publish-btn (148×38)</div></div>
              </div>
            </div>
            <div class="dash-grid">
              <div class="dash-card"><div class="dash-label">Active Sessions</div><div class="dash-kpi">1,482</div></div>
              <div class="dash-card"><div class="dash-label">API Latency (p95)</div><div class="dash-kpi">42 ms</div></div>
              <div class="dash-card"><div class="dash-label">Failed Requests</div><div class="dash-kpi" style="color:#f87171;">1 (500)</div></div>
            </div>
            <div class="dash-table">
              <div style="font-size:13px;font-weight:600;color:#cbd5e1;">Deployment Preview Queue</div>
              <div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #1e293b;font-size:12px;">
                <span>feat/onboarding-flow</span><span style="color:#4ade80;">Ready</span>
              </div>
              <div style="display:flex;justify-content:space-between;padding:8px 0;font-size:12px;">
                <span>fix/webhook-signature</span><span style="color:#f87171;">POST /api/publish returned 500</span>
              </div>
            </div>
          </div>
          <div class="toast">
            <span style="color:#38bdf8;font-size:15px;">ℹ</span>
            <span>Picked <strong>&lt;button&gt; (#publish-btn)</strong> — selector &amp; screenshot ready for the agent.</span>
          </div>
        </div>
        <div class="drawer">
          <div class="drawer-head">
            <div class="drawer-tabs">
              <span class="d-tab active">Console</span>
              <span class="d-tab active" style="opacity:0.8;">Network</span>
            </div>
            <div style="font-size:11px;color:#9d9d9d;">Filter: All &nbsp;|&nbsp; Clear</div>
          </div>
          <div class="drawer-split">
            <div class="drawer-col">
              <div class="col-subhead">Console (2 errors)</div>
              <div class="log-line"><span>11:42:08</span><span style="color:#9ca3af;">LOG</span><span>[app] Dashboard hydrated in 38ms</span></div>
              <div class="log-line warn"><span>11:42:11</span><span>WARN</span><span>Missing publish_token header in dev env</span></div>
              <div class="log-line err"><span>11:42:12</span><span>ERROR</span><span>PublishError: POST /api/publish failed (HTTP 500)</span></div>
              <div class="log-line err"><span>11:42:12</span><span>ERROR</span><span>Uncaught (in promise) Error: Missing release signature</span></div>
            </div>
            <div class="drawer-col">
              <div class="col-subhead">Network</div>
              <div class="net-row"><span>200</span><span>GET</span><span>document</span><span>http://localhost:3000/dashboard</span></div>
              <div class="net-row"><span>200</span><span>GET</span><span>fetch</span><span>http://localhost:3000/api/metrics</span></div>
              <div class="net-row fail"><span>500</span><span>POST</span><span>fetch</span><span>http://localhost:3000/api/publish</span></div>
              <div class="net-row"><span>200</span><span>GET</span><span>xhr</span><span>http://localhost:3000/api/deployments</span></div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="statusbar">
      <div>main &nbsp; 0 ⚠ 2 ⊗</div>
      <div class="status-right"><span class="status-browser">🌐 Browser (1)</span><span>TypeScript React</span></div>
    </div>
  </div>
  </body></html>`;
}

function buildTabManagerMobileHtml() {
  const shieldSvg = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="#c084fc" stroke-width="2" style="flex-shrink:0;"><path d="M12 3l7 3v5c0 4.5-3 8.2-7 9.5C8 19.2 5 15.5 5 11V6l7-3z"/></svg>`;
  const globeSvg = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="#38bdf8" stroke-width="2" style="flex-shrink:0;"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg>`;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${baseCss()}
    .qp-overlay {
      position: absolute; top: 14px; left: 26px;
      width: 530px; background: #252526; border: 1px solid #454545; border-radius: 6px;
      box-shadow: 0 16px 44px rgba(0,0,0,0.7); z-index: 20; overflow: hidden;
    }
    .qp-input-row {
      display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-bottom: 1px solid #383838;
    }
    .qp-input {
      flex: 1; background: #3c3c3c; border: 1px solid #007fd4; border-radius: 3px;
      padding: 4px 8px; color: #ffffff; font-size: 12px;
    }
    .qp-row {
      display: flex; align-items: center; justify-content: space-between; padding: 6px 12px;
      font-size: 12px; color: #cccccc;
    }
    .qp-row.active { background: #04395e; color: #ffffff; }
    .qp-row-left { display: flex; align-items: center; gap: 8px; overflow: hidden; }
    .qp-url { color: #8c8c8c; font-size: 11.5px; }
    .qp-row.active .qp-url { color: #bae6fd; }
    .qp-sep { height: 1px; background: #383838; margin: 3px 0; }
    .phone-frame {
      margin-left: auto; margin-right: 48px;
      width: 340px; height: 640px; background: #0f172a; border: 1px solid #334155;
      border-radius: 16px; box-shadow: 0 18px 44px rgba(0,0,0,0.65);
      padding: 28px 24px; display: flex; flex-direction: column; gap: 16px; color: #f8fafc;
    }
    .phone-input {
      height: 40px; border-radius: 8px; background: #1e293b; border: 1px solid #334155;
      padding: 0 12px; display: flex; align-items: center; color: #94a3b8; font-size: 12.5px;
    }
    .phone-btn {
      height: 42px; border-radius: 8px; background: linear-gradient(135deg, #9333ea, #6366f1);
      display: flex; align-items: center; justify-content: center; font-weight: 600; font-size: 13px; color: #fff;
    }
  </style></head><body>
  <div class="ide">
    <div class="titlebar">
      <div class="titlebar-left"><div class="app-mark">A</div><div class="menu-items"><span>File</span><span>Edit</span><span>View</span><span>Go</span><span>Terminal</span></div></div>
      <div class="titlebar-center">antigravity-ide-browser — Antigravity IDE</div>
      <div class="titlebar-right"><span>Ctrl+Alt+B</span></div>
    </div>
    <div class="workspace">
      ${activityBarHtml(4)}
      <div class="sidebar" style="width:265px;">
        <div class="sidebar-header"><span>IDE Browser: Browser Tabs</span><span class="sidebar-actions"><span>+</span>${shieldSvg}<span>↗</span></span></div>
        <div class="tree-list">
          <div class="tree-item">${globeSvg}<span>Analytics · Local Dev</span><span class="tree-sub">localhost:3000</span></div>
          <div class="tree-item">${globeSvg}<span>Neurothread AI</span><span class="tree-sub">neurothread.ai</span></div>
          <div class="tree-item selected">${shieldSvg}<span>Sign Up Flow</span><span class="tree-sub">×</span></div>
        </div>
      </div>
      <div class="editor-col">
        <div class="editor-tabs">
          <div class="tabs-left">
            <div class="editor-tab">${globeSvg} localhost:3000</div>
            <div class="editor-tab active">${shieldSvg} [Incognito] Sign Up Flow <span style="opacity:0.6;margin-left:4px;">×</span></div>
          </div>
          <div class="tabs-right">${globeSvg}<span>◫</span><span>···</span></div>
        </div>
        <div class="browser-toolbar">
          <span class="tb-btn">←</span>
          <span class="tb-btn disabled">→</span>
          <span class="tb-btn">↻</span>
          <span class="mode-badge ephemeral">Incognito</span>
          <div class="url-bar">http://localhost:3000/signup</div>
          <span class="vp-select">Mobile 390×844 ▾</span>
          <span class="tb-btn">⌖ Pick</span>
          <span class="tb-btn">DevTools</span>
          <span class="tb-btn">+ Tab</span>
          <span class="tb-btn">+ Incognito</span>
          <span class="tb-btn">↗</span>
        </div>
        <div class="stage" style="padding:18px 24px;">
          <div class="qp-overlay">
            <div class="qp-input-row">
              <div class="qp-input">Select a browser tab</div>
              <span style="color:#cccccc;font-size:12px;" title="Close All">✕✕</span>
            </div>
            <div class="qp-row"><div class="qp-row-left">${globeSvg}<span>Analytics · Local Dev</span><span class="qp-url">http://localhost:3000/dashboard</span></div><span>×</span></div>
            <div class="qp-row"><div class="qp-row-left">${globeSvg}<span>Neurothread — AI Canvas</span><span class="qp-url">https://neurothread.ai/</span></div><span>×</span></div>
            <div class="qp-row active"><div class="qp-row-left">${shieldSvg}<span>Sign Up Flow</span><span class="qp-url">http://localhost:3000/signup</span></div><span>×</span></div>
            <div class="qp-sep"></div>
            <div class="qp-row"><div class="qp-row-left"><span>+</span><span>New IDE Browser Tab</span></div></div>
            <div class="qp-row"><div class="qp-row-left">${shieldSvg}<span>New Ephemeral (Incognito) Tab</span></div></div>
          </div>
          <div class="phone-frame">
            <div style="font-size:11px;color:#c084fc;font-weight:700;letter-spacing:0.06em;">EPHEMERAL CONTEXT · NO COOKIES</div>
            <div style="font-size:24px;font-weight:700;">Create your account</div>
            <div style="font-size:12.5px;color:#94a3b8;line-height:1.45;">Testing responsive mobile signup in an isolated incognito context.</div>
            <div class="phone-input">alex@example.com</div>
            <div class="phone-input">••••••••••••</div>
            <div class="phone-btn">Continue with Email</div>
            <div style="margin-top:auto;padding-top:12px;border-top:1px solid #1e293b;font-size:11px;color:#64748b;text-align:center;">
              Cookies &amp; localStorage wiped automatically on tab close
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="statusbar">
      <div>main &nbsp; 0 ⚠ 0</div>
      <div class="status-right"><span class="status-browser">🌐 Browser (3)</span><span>UTF-8</span></div>
    </div>
  </div>
  </body></html>`;
}

function buildSocialPreviewHtml(logoSvg, heroDataUrl) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%; height: 100%; overflow: hidden;
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, Inter, sans-serif;
      background: radial-gradient(circle at 15% 20%, #172554 0%, #0b1120 50%, #060913 100%);
      color: #f8fafc;
    }
    .grid-bg {
      position: absolute; inset: 0;
      background-image: linear-gradient(rgba(56,189,248,0.06) 1px, transparent 1px),
                        linear-gradient(90deg, rgba(56,189,248,0.06) 1px, transparent 1px);
      background-size: 36px 36px;
    }
    .card {
      position: relative; z-index: 2; width: 100%; height: 100%;
      padding: 46px 52px; display: grid; grid-template-columns: 1.02fr 1.18fr; gap: 36px; align-items: center;
    }
    .left { display: flex; flex-direction: column; gap: 20px; }
    .brand-row { display: flex; align-items: center; gap: 14px; }
    .logo-wrap { width: 52px; height: 52px; flex-shrink: 0; }
    .logo-wrap svg { width: 100%; height: 100%; display: block; }
    .repo-tag {
      padding: 4px 11px; border-radius: 999px; background: rgba(56,189,248,0.14);
      border: 1px solid rgba(56,189,248,0.35); color: #7dd3fc; font-size: 12px; font-weight: 600;
    }
    h1 {
      font-size: 46px; line-height: 1.08; font-weight: 800; letter-spacing: -0.025em;
      background: linear-gradient(135deg, #ffffff 0%, #bae6fd 100%);
      -webkit-background-clip: text; -webkit-text-fill-color: transparent;
    }
    .subtitle {
      font-size: 18px; line-height: 1.5; color: #cbd5e1; max-width: 500px;
    }
    .pills { display: flex; flex-wrap: wrap; gap: 9px; margin-top: 4px; }
    .pill {
      padding: 6px 12px; border-radius: 8px; background: rgba(15, 23, 42, 0.85);
      border: 1px solid rgba(148, 163, 184, 0.25); color: #e2e8f0; font-size: 12.5px; font-weight: 600;
    }
    .preview-frame {
      border-radius: 12px; overflow: hidden; border: 1px solid rgba(56, 189, 248, 0.35);
      box-shadow: 0 28px 70px rgba(0, 0, 0, 0.72), 0 0 40px rgba(56, 189, 248, 0.14);
      background: #181818;
    }
    .preview-frame img { width: 100%; height: auto; display: block; }
  </style></head><body>
    <div class="grid-bg"></div>
    <div class="card">
      <div class="left">
        <div class="brand-row">
          <div class="logo-wrap">${logoSvg}</div>
          <span class="repo-tag">Open Source · MIT · Antigravity IDE / VS Code</span>
        </div>
        <h1>Antigravity IDE Browser</h1>
        <p class="subtitle">Isolated Chromium tabs inside your IDE — shared live with your AI coding agent via MCP, without touching your personal Chrome.</p>
        <div class="pills">
          <span class="pill">Real Editor Tabs</span>
          <span class="pill">Persistent &amp; Incognito</span>
          <span class="pill">Pick Element</span>
          <span class="pill">Console &amp; Network</span>
          <span class="pill">18 MCP Tools</span>
        </div>
      </div>
      <div class="preview-frame">
        <img src="${heroDataUrl}" />
      </div>
    </div>
  </body></html>`;
}

async function renderShot(browser, width, height, html, filename) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.waitForTimeout(200);
  const outPath = path.join(outDir, filename);
  await page.screenshot({ path: outPath, type: 'png' });
  await ctx.close();
  const stat = fs.statSync(outPath);
  console.log(`Generated ${filename} (${Math.round(stat.size / 1024)} KB)`);
  return outPath;
}

async function main() {
  const browser = await launchBrowser();
  try {
    const liveHeroUrl = await captureLiveHeroPage(browser);
    const heroPath = await renderShot(browser, 1440, 860, buildHeroHtml(liveHeroUrl), 'hero-browser-tab.png');
    await renderShot(browser, 1440, 860, buildDevtoolsPickHtml(), 'devtools-pick-element.png');
    await renderShot(browser, 1440, 860, buildTabManagerMobileHtml(), 'tab-manager-mobile.png');

    const logoSvg = fs.readFileSync(logoSvgPath, 'utf8');
    const heroDataUrl = `data:image/png;base64,${fs.readFileSync(heroPath).toString('base64')}`;
    await renderShot(browser, 1280, 640, buildSocialPreviewHtml(logoSvg, heroDataUrl), 'social-preview.png');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
