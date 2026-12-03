# Antigravity IDE Browser

Embedded, isolated Chromium browser tabs right inside **Antigravity IDE** (and **VS Code**), shared in real time with your AI coding agent via **MCP** — keeping your personal Chrome profile completely untouched.

![Antigravity IDE Browser — Live editor tab shared with the coding agent](./docs/assets/hero-browser-tab.png)

---

## Why This Exists

- **True Editor Tabs inside Antigravity IDE:** Open live web apps (`localhost`, staging, documentation, external sites) right alongside your code, markdown, and settings tabs—no `X-Frame-Options` or `CSP` iframe blocks.
- **Shared Co-Browsing with Your Agent:** Both you and the agent operate on the exact same isolated browser session. When the agent opens a URL, an editor tab appears automatically in your IDE window; you can take over to sign in or click **Pick Element** so the agent inspects the exact DOM node you pointed at.
- **Zero Interference with Personal Chrome:** Runs a dedicated headless Chromium daemon with its own persistent profile (`~/.gemini/antigravity-ide-browser/profile`) plus per-tab **Ephemeral (Incognito)** mode for clean cookie-isolated tests.
- **Multi-Window Workspace Routing:** Automatically routes new tabs to the matching Antigravity IDE window by `workspacePath` or window focus.

---

## Features

- **Browser Toolbar:** Back, Forward, Reload, `Persistent` / `Incognito` badge, URL bar, live **Agent Active** status pill, Viewport presets (`Fit Tab`, `Desktop 1280×800`, `Tablet 768×1024`, `Mobile 390×844`), **Pick Element** overlay, **+ Tab / + Incognito**, and **Open in External Browser**.
- **Built-in DevTools Drawer:** Resizable bottom panel with live **Console** logs (`All`, `Error`, `Warn`, `Log` filters + error badge) and **Network** requests (`All`, `Failed` filters, status, method, type, duration).
- **Tab Management:**
  - **Activity Bar** (`Globe` icon → *Browser Tabs* sidebar view)
  - **QuickPick Tab Switcher** (`Ctrl+Alt+B` / `Cmd+Alt+B`, Editor Title globe icon, or Status Bar `Browser` button) with per-tab close (`×`) and **Close All**.
- **18 MCP Tools + Global Rule & Skill:** Automatically teaches the Antigravity agent to prefer `ide-browser` instead of launching `/browser` on your personal Chrome.

---

## Screenshots

### Pick Element + Console & Network DevTools Drawer
Click **Pick** in the browser toolbar to highlight any DOM node, copy its selector, and inspect its cropped screenshot + console/network errors alongside the agent.

![Pick Element and DevTools drawer](./docs/assets/devtools-pick-element.png)

### Tab Switcher (`Ctrl+Alt+B`), Activity Bar Sidebar & Ephemeral Mobile Mode
Manage all open tabs from the Activity Bar **Browser Tabs** view or `Ctrl+Alt+B` QuickPick, and test responsive layouts in cookie-isolated **Incognito** tabs.

![Browser Tab switcher and Incognito Mobile viewport](./docs/assets/tab-manager-mobile.png)

---

## Prerequisites

- **Node.js 20+**
- **Antigravity IDE** (or **VS Code 1.95+**)
- **Chromium / Google Chrome / Microsoft Edge** (automatically uses Playwright's bundled Chromium if installed, falling back to system Chrome or Edge with an isolated profile)

---

## Quick Installation (Windows, macOS, Linux)

```bash
git clone https://github.com/nachovoss/antigravity-ide-browser.git
cd antigravity-ide-browser
npm install
npm run build
npm run package:vsix
npm run install:local
```

If Playwright does not find a local Chrome/Edge/Chromium binary on your machine, install Playwright's Chromium once:

```bash
npx playwright install chromium
```

### Installer Options

```bash
# Default: auto-detect Antigravity IDE (falls back to VS Code)
npm run install:local

# Install VSIX into VS Code or both IDEs
node scripts/install-local.mjs --ide=code
node scripts/install-local.mjs --ide=both

# Install only the Antigravity plugin & runtime config (skip VSIX)
node scripts/install-local.mjs --skip-vsix
```

After running `install:local`, reload your IDE window once (`Ctrl+Shift+P` / `Cmd+Shift+P` → **`Developer: Reload Window`**) so the `.vsix` extension activates.

---

## Shortcuts & IDE Commands

| Action | Shortcut / Location |
| :--- | :--- |
| Select / Manage Browser Tabs | `Ctrl+Alt+B` (`Cmd+Alt+B` on macOS), Activity Bar Globe icon, Editor Title Globe icon, or Status Bar `Browser` |
| `IDE Browser: Select Browser Tab` | Command Palette |
| `IDE Browser: New Tab` | Command Palette / Sidebar `+` |
| `IDE Browser: New Ephemeral (Incognito) Tab` | Command Palette / Sidebar Shield icon |
| `IDE Browser: Open URL...` | Command Palette / Sidebar External Link icon |

---

## Extension Settings

| Setting | Default | Description |
| :--- | :--- | :--- |
| `antigravityIdeBrowser.autoOpenAgentTabs` | `true` | Automatically open an Editor Tab when the agent opens a new browser tab. |
| `antigravityIdeBrowser.defaultUrl` | `http://localhost:3000` | Default URL when opening a new IDE browser tab. |
| `antigravityIdeBrowser.daemonScript` | `""` | Optional override path to the daemon entrypoint (`packages/daemon/dist/index.js`). |

---

## MCP Tools Reference (`ide_browser`)

| Tool | Description |
| :--- | :--- |
| `browser_open_tab` | Open a new persistent or `ephemeral` tab (supports `workspacePath` and `viewport`). |
| `browser_list_tabs` | List all currently open tabs and their state. |
| `browser_close_tab` | Close a tab by `tabId`. |
| `browser_navigate` | Navigate (`goto`, `back`, `forward`, `reload`). |
| `browser_snapshot` | Capture a compact DOM/accessibility tree with `[eN]` element refs. |
| `browser_click` | Click by `[eN]` ref, CSS selector, or `(x, y)` coordinates. |
| `browser_type` | Type text into an input/editable element by `ref` or `selector`. |
| `browser_press_key` | Press a keyboard key or shortcut (e.g. `Enter`, `Escape`, `Control+a`). |
| `browser_scroll` | Scroll the page by `deltaX` / `deltaY`. |
| `browser_hover` | Hover over an element by `ref` or `selector`. |
| `browser_select_option` | Select an option in a `<select>` element. |
| `browser_set_viewport` | Switch between `fit`, `desktop`, `tablet`, `mobile`, or custom dimensions. |
| `browser_screenshot` | Capture a PNG screenshot (viewport or `fullPage`). |
| `browser_get_console_logs` | Read captured console logs and uncaught page errors. |
| `browser_get_network_requests` | Read captured network requests (optionally `failedOnly: true`). |
| `browser_evaluate` | Evaluate JavaScript inside the page context. |
| `browser_wait` | Wait for a CSS selector, visible text, or load state. |
| `browser_get_picked_element` | Retrieve selector, DOM metadata, and cropped PNG of the element picked in the IDE tab. |

---

## Architecture

```text
antigravity-ide-browser/
├── packages/
│   ├── daemon/            # Shared Playwright/Chromium + CDP Screencast + HTTP/WS server
│   ├── mcp-server/        # Stdio MCP server (auto-starts & communicates with daemon)
│   └── vscode-extension/  # Antigravity IDE / VS Code extension (.vsix) for Editor Tabs
├── plugin/                # Antigravity Plugin (plugin.json, rules/AGENTS.md, skills/)
├── scripts/
│   ├── install-local.mjs  # Cross-platform local installer (plugin + VSIX)
│   └── verify-e2e.mjs     # End-to-end test suite (MCP + WS screencast + Pick Element + isolation)
└── .github/workflows/     # CI build, typecheck, VSIX packaging & tag release automation
```

---

## Development & Verification

```bash
npm run build
npm --workspace=packages/vscode-extension run typecheck
npm run package:vsix
npm run verify
```

### Publishing Releases

Tagging a release (`git tag v0.1.0 && git push origin v0.1.0`) triggers `.github/workflows/ci-release.yml` to build, verify, package `antigravity-ide-browser.vsix`, and attach it to a GitHub Release automatically. You can also publish the `.vsix` to [Open VSX](https://open-vsx.org/) or the VS Code Marketplace from `packages/vscode-extension/`.

## License

[MIT](./LICENSE)
