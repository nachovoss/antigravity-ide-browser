# Antigravity IDE Browser

Isolated, interactive Chromium browser tabs right inside **Antigravity IDE** and **VS Code**, synchronized in real time with your AI coding agent via MCP.

## Features

- **Real Editor Tabs:** Browse `localhost` dev servers, docs, and external web apps alongside your code tabs without iframe/CSP restrictions.
- **Persistent & Ephemeral (Incognito) Modes:** Keep dev logins in an isolated IDE browser profile (`~/.gemini/antigravity-ide-browser/profile`) or open clean cookie-isolated tabs per task.
- **Co-Browsing & Pick Element:** Watch your agent act live, take over input anytime, or click **Pick** to highlight and capture any element's selector, HTML, and screenshot for the agent.
- **Built-in DevTools Drawer:** Live **Console** and **Network** inspector inside each browser tab.
- **Viewport Presets:** Switch between `Fit Tab`, `Desktop (1280×800)`, `Tablet (768×1024)`, and `Mobile (390×844)`.
- **Tab Management:** Manage open tabs from the **Activity Bar** (`Browser Tabs`), **Command Palette**, Status Bar, or `Ctrl+Alt+B` (`Cmd+Alt+B` on macOS).

## Commands & Shortcuts

- `Ctrl+Alt+B` / `Cmd+Alt+B` — **IDE Browser: Select Browser Tab**
- `IDE Browser: New Tab`
- `IDE Browser: New Ephemeral (Incognito) Tab`
- `IDE Browser: Open URL...`

## Settings

- `antigravityIdeBrowser.autoOpenAgentTabs` (default `true`): Automatically open an Editor Tab when the agent opens a new browser tab.
- `antigravityIdeBrowser.defaultUrl` (default `http://localhost:3000`): Default URL for new tabs.
- `antigravityIdeBrowser.daemonScript` (default `""`): Optional custom path to the browser daemon script.

## Full Setup (MCP Plugin + Daemon)

This extension pairs with the Antigravity MCP plugin and shared Chromium daemon. See the [antigravity-ide-browser repository](https://github.com/nachovoss/antigravity-ide-browser) for full setup and MCP tools documentation.
