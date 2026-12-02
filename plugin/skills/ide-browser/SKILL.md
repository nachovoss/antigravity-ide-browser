---
name: ide-browser
description: Drive and inspect isolated Chromium browser tabs embedded inside Antigravity IDE via MCP. Use when previewing localhost dev servers, testing web flows, reading console/network errors, checking responsive viewports, or inspecting elements picked by the user in an IDE browser tab.
---

# IDE Browser Workflow

Use the `ide_browser` MCP server tools to inspect and interact with web apps directly inside Antigravity IDE editor tabs, without touching the user's personal Chrome browser.

## 1. Reuse or Open Tabs

1. Call `browser_list_tabs` first to see if a tab is already open for the target URL (especially tabs the user opened in the IDE).
2. If you need a new tab, call `browser_open_tab`:
   - Always pass `workspacePath` set to the active workspace root directory so the tab opens in the exact IDE window for this conversation when multiple windows are open.
   - Leave `ephemeral` unset/`false` for normal dev work so logins and session state persist in the isolated IDE profile.
   - Set `ephemeral: true` when testing clean signups, logged-out views, or cookie-isolated flows.

## 2. Inspect Before Acting (`browser_snapshot`)

Always call `browser_snapshot` before clicking or typing:
- It returns a compact DOM/accessibility tree with interactive element refs like `[e1]`, `[e2]`.
- Pass `ref: "e1"` to `browser_click`, `browser_type`, `browser_hover`, or `browser_select_option`.
- Re-run `browser_snapshot` after navigation or major DOM updates since refs refresh on each snapshot.

## 3. Debug Console, Network, and Visuals

- Call `browser_get_console_logs` (optionally `level: "error"`) to catch runtime exceptions and warnings.
- Call `browser_get_network_requests` (optionally `failedOnly: true`) to catch failed API calls or `>= 400` responses.
- Call `browser_screenshot` when you need to visually verify layout, styling, or rendering.
- Call `browser_set_viewport` (`desktop`, `tablet`, `mobile`, `fit`, or custom `width`/`height`) for responsive testing.

## 4. User Picked Elements (Co-Browsing)

If the user used the **Pick Element** button in an IDE browser tab, call `browser_get_picked_element` to retrieve the element's CSS selector, tag/attributes, outerHTML, page URL, and cropped screenshot.
