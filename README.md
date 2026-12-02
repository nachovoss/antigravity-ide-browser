# Antigravity IDE Browser

Embedded, isolated Chromium browser tabs right inside **Antigravity IDE** (and VS Code), shared in real time between you and your coding agent via **MCP**.

Instead of hijacking your personal Google Chrome profile, both you and the agent operate on the same isolated Chromium daemon:
- **You** see live interactive browser tabs right next to your code, markdowns, and settings—with URL bar, back/forward/reload, viewport presets, Pick Element mode, and a collapsible Console + Network drawer.
- **Your Agent** controls and inspects those exact tabs over MCP (`browser_open_tab`, `browser_snapshot`, `browser_click`, `browser_type`, `browser_get_console_logs`, `browser_get_network_requests`, `browser_screenshot`, `browser_get_picked_element`, etc.), and tabs opened by the agent automatically appear in your IDE.

## Architecture

```text
antigravity-ide-browser/
├── packages/
│   ├── daemon/            # Shared Playwright/Chromium + CDP screencast + HTTP/WS server
│   ├── mcp-server/        # Stdio MCP server (auto-starts/connects to daemon)
│   └── vscode-extension/  # Antigravity IDE / VS Code extension (.vsix) for Editor Tabs
├── plugin/                # Antigravity Plugin (plugin.json, rules/AGENTS.md, skills/)
└── scripts/               # Local installer and end-to-end verification
```

### Session Modes
- **Persistent (default)**: Dedicated isolated profile at `~/.gemini/antigravity-ide-browser/profile` so dev logins stay saved without touching your personal Chrome.
- **Ephemeral / Incognito**: Fresh isolated browser context per tab, wiped immediately when the tab closes.

## Commands & Shortcuts (IDE)
- Status Bar: Click `$(globe) Browser` to open a new browser tab.
- Command Palette (`Ctrl+Shift+P`):
  - `IDE Browser: New Tab`
  - `IDE Browser: New Ephemeral (Incognito) Tab`
  - `IDE Browser: Open URL...`

## Build, Verify & Install

```bash
npm install
npm run build
npm run package:vsix
npm run verify
npm run install:local
```

After running `npm run install:local`, reload your Antigravity IDE window once (`Developer: Reload Window`) so the newly installed `.vsix` extension activates.
