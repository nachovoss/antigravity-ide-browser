# IDE Browser Priority Rule

When you need to open, preview, test, debug, inspect, or interact with a web application, localhost dev server, or documentation URL:

- **Always prefer the `ide-browser` MCP tools** (`browser_list_tabs`, `browser_open_tab`, `browser_navigate`, `browser_snapshot`, `browser_click`, `browser_type`, `browser_get_console_logs`, `browser_get_network_requests`, `browser_screenshot`, `browser_get_picked_element`, etc.).
- **Do NOT** launch the `/browser` subagent or attach to the user's personal Google Chrome unless the user explicitly asks to use their personal Chrome or Chrome DevTools profile.
- Tabs opened with `browser_open_tab` automatically appear inside the user's Antigravity IDE editor tabs and stay isolated from their personal browser. Always pass `workspacePath` set to your current active workspace root when calling `browser_open_tab` so the tab opens in the exact IDE window hosting this session.
- When the user mentions they clicked **"Pick Element"** (or copied a picked element from an IDE browser tab), call `browser_get_picked_element` to inspect its selector, DOM context, and cropped screenshot.
