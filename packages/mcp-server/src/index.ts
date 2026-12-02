import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { callDaemon } from './daemonClient.js';

interface TabState {
  id: string;
  ephemeral: boolean;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  viewport: { width: number; height: number; preset: string };
}

interface PickedElement {
  tabId: string;
  tagName: string;
  id?: string;
  className?: string;
  cssSelector: string;
  role?: string;
  ariaLabel?: string;
  text: string;
  attributes: Record<string, string>;
  rect: { x: number; y: number; width: number; height: number };
  outerHTML: string;
  url: string;
  pageTitle: string;
  screenshotBase64?: string;
  timestamp: number;
}

function jsonText(data: unknown): { content: Array<{ type: 'text'; text: string }> } {
  return {
    content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
  };
}

function errorResult(err: unknown): { isError: true; content: Array<{ type: 'text'; text: string }> } {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [{ type: 'text', text: `Error: ${message}` }],
  };
}

const server = new McpServer({
  name: 'antigravity-ide-browser',
  version: '0.1.0',
});

server.tool(
  'browser_open_tab',
  'Open a new isolated browser tab inside Antigravity IDE. Automatically appears as an editor tab for the user.',
  {
    url: z.string().optional().describe('Initial URL to navigate to (e.g. http://localhost:3000)'),
    ephemeral: z
      .boolean()
      .optional()
      .describe('If true, opens an isolated incognito/ephemeral tab with clean cookies/storage; otherwise uses the shared IDE persistent profile.'),
    workspacePath: z
      .string()
      .optional()
      .describe('Absolute path of the active workspace root so the tab opens in the matching Antigravity IDE window when multiple windows are open.'),
    viewport: z
      .object({
        preset: z.enum(['fit', 'desktop', 'tablet', 'mobile', 'custom']).optional(),
        width: z.number().int().min(240).max(3840).optional(),
        height: z.number().int().min(240).max(2400).optional(),
      })
      .optional()
      .describe('Optional initial viewport preset or dimensions'),
  },
  async ({ url, ephemeral, workspacePath, viewport }) => {
    try {
      const data = await callDaemon<{ tab: TabState }>('POST', '/tabs', { url, ephemeral, workspacePath, viewport });
      return jsonText(data.tab);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.tool('browser_list_tabs', 'List all open tabs in the shared IDE browser.', {}, async () => {
  try {
    const data = await callDaemon<{ tabs: TabState[] }>('GET', '/tabs');
    return jsonText(data);
  } catch (err) {
    return errorResult(err);
  }
});

server.tool(
  'browser_close_tab',
  'Close an open IDE browser tab by tabId.',
  {
    tabId: z.string().min(1).describe('ID of the tab to close'),
  },
  async ({ tabId }) => {
    try {
      const data = await callDaemon('DELETE', `/tabs/${encodeURIComponent(tabId)}`);
      return jsonText(data);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.tool(
  'browser_navigate',
  'Navigate an IDE browser tab to a URL, or perform back, forward, or reload.',
  {
    tabId: z.string().min(1).describe('Target tab ID'),
    url: z.string().optional().describe('Destination URL when action is "goto" (default)'),
    action: z.enum(['goto', 'back', 'forward', 'reload']).optional().describe('Navigation action (defaults to "goto")'),
  },
  async ({ tabId, url, action }) => {
    try {
      const act = action ?? 'goto';
      const id = encodeURIComponent(tabId);
      if (act === 'back') return jsonText((await callDaemon<{ tab: TabState }>('POST', `/tabs/${id}/back`, {})).tab);
      if (act === 'forward') return jsonText((await callDaemon<{ tab: TabState }>('POST', `/tabs/${id}/forward`, {})).tab);
      if (act === 'reload') return jsonText((await callDaemon<{ tab: TabState }>('POST', `/tabs/${id}/reload`, {})).tab);
      if (!url) throw new Error('url is required when action is "goto".');
      return jsonText((await callDaemon<{ tab: TabState }>('POST', `/tabs/${id}/navigate`, { url })).tab);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.tool(
  'browser_snapshot',
  'Capture a compact interactive DOM/accessibility snapshot of the page with [eN] element refs for reliable clicking and typing.',
  {
    tabId: z.string().min(1).describe('Target tab ID'),
    maxLength: z.number().int().min(1000).max(100000).optional().describe('Optional max character length'),
  },
  async ({ tabId, maxLength }) => {
    try {
      const data = await callDaemon<{ url: string; title: string; refCount: number; tree: string; truncated: boolean }>(
        'POST',
        `/tabs/${encodeURIComponent(tabId)}/snapshot`,
        { maxLength },
      );
      const header = `URL: ${data.url}\nTitle: ${data.title}\nInteractive refs: ${data.refCount}${data.truncated ? ' (truncated)' : ''}\n---\n`;
      return {
        content: [{ type: 'text', text: header + data.tree }],
      };
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.tool(
  'browser_click',
  'Click an element by [eN] ref (from browser_snapshot), CSS selector, or x/y coordinates.',
  {
    tabId: z.string().min(1).describe('Target tab ID'),
    ref: z.string().optional().describe('Element ref from browser_snapshot, e.g. "e1"'),
    selector: z.string().optional().describe('CSS or Playwright selector'),
    x: z.number().optional().describe('Viewport X coordinate'),
    y: z.number().optional().describe('Viewport Y coordinate'),
    button: z.enum(['left', 'right', 'middle']).optional(),
    clickCount: z.number().int().min(1).max(3).optional(),
  },
  async ({ tabId, ref, selector, x, y, button, clickCount }) => {
    try {
      const data = await callDaemon('POST', `/tabs/${encodeURIComponent(tabId)}/click`, {
        ref,
        selector,
        x,
        y,
        button,
        clickCount,
      });
      return jsonText(data);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.tool(
  'browser_type',
  'Type text into an input/textarea/editable element identified by ref or selector.',
  {
    tabId: z.string().min(1).describe('Target tab ID'),
    text: z.string().describe('Text to type'),
    ref: z.string().optional().describe('Element ref from browser_snapshot, e.g. "e2"'),
    selector: z.string().optional().describe('CSS or Playwright selector'),
    clear: z.boolean().optional().describe('Clear existing value before typing (default true)'),
    pressEnter: z.boolean().optional().describe('Press Enter after typing (default false)'),
  },
  async ({ tabId, text, ref, selector, clear, pressEnter }) => {
    try {
      const data = await callDaemon('POST', `/tabs/${encodeURIComponent(tabId)}/type`, {
        text,
        ref,
        selector,
        clear,
        pressEnter,
      });
      return jsonText(data);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.tool(
  'browser_press_key',
  'Press a single keyboard key or shortcut (e.g. "Enter", "Escape", "Tab", "Control+a").',
  {
    tabId: z.string().min(1).describe('Target tab ID'),
    key: z.string().min(1).describe('Playwright key name'),
  },
  async ({ tabId, key }) => {
    try {
      const data = await callDaemon('POST', `/tabs/${encodeURIComponent(tabId)}/press-key`, { key });
      return jsonText(data);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.tool(
  'browser_scroll',
  'Scroll the page by deltaX/deltaY pixels.',
  {
    tabId: z.string().min(1).describe('Target tab ID'),
    deltaX: z.number().optional().describe('Horizontal scroll pixels (default 0)'),
    deltaY: z.number().optional().describe('Vertical scroll pixels (default 400)'),
    x: z.number().optional().describe('Cursor X coordinate'),
    y: z.number().optional().describe('Cursor Y coordinate'),
  },
  async ({ tabId, deltaX, deltaY, x, y }) => {
    try {
      const data = await callDaemon('POST', `/tabs/${encodeURIComponent(tabId)}/scroll`, { deltaX, deltaY, x, y });
      return jsonText(data);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.tool(
  'browser_hover',
  'Hover over an element by ref or CSS selector.',
  {
    tabId: z.string().min(1).describe('Target tab ID'),
    ref: z.string().optional().describe('Element ref from browser_snapshot'),
    selector: z.string().optional().describe('CSS selector'),
  },
  async ({ tabId, ref, selector }) => {
    try {
      const data = await callDaemon('POST', `/tabs/${encodeURIComponent(tabId)}/hover`, { ref, selector });
      return jsonText(data);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.tool(
  'browser_select_option',
  'Select an option in a <select> element by value or visible label.',
  {
    tabId: z.string().min(1).describe('Target tab ID'),
    value: z.string().describe('Option value or visible text'),
    ref: z.string().optional().describe('Element ref from browser_snapshot'),
    selector: z.string().optional().describe('CSS selector'),
  },
  async ({ tabId, value, ref, selector }) => {
    try {
      const data = await callDaemon('POST', `/tabs/${encodeURIComponent(tabId)}/select-option`, {
        value,
        ref,
        selector,
      });
      return jsonText(data);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.tool(
  'browser_set_viewport',
  'Change the viewport size or preset (desktop, tablet, mobile, fit) for responsive testing.',
  {
    tabId: z.string().min(1).describe('Target tab ID'),
    preset: z.enum(['fit', 'desktop', 'tablet', 'mobile', 'custom']).optional(),
    width: z.number().int().min(240).max(3840).optional(),
    height: z.number().int().min(240).max(2400).optional(),
  },
  async ({ tabId, preset, width, height }) => {
    try {
      const data = await callDaemon<{ tab: TabState }>('POST', `/tabs/${encodeURIComponent(tabId)}/viewport`, {
        preset,
        width,
        height,
      });
      return jsonText(data.tab);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.tool(
  'browser_screenshot',
  'Capture a PNG screenshot of the tab (viewport or full page).',
  {
    tabId: z.string().min(1).describe('Target tab ID'),
    fullPage: z.boolean().optional().describe('Capture full scrollable page (default false)'),
  },
  async ({ tabId, fullPage }) => {
    try {
      const data = await callDaemon<{ base64: string; width: number; height: number }>(
        'POST',
        `/tabs/${encodeURIComponent(tabId)}/screenshot`,
        { fullPage: Boolean(fullPage) },
      );
      return {
        content: [
          {
            type: 'image',
            data: data.base64,
            mimeType: 'image/png',
          },
          {
            type: 'text',
            text: `Screenshot captured (${data.width}x${data.height}, fullPage=${Boolean(fullPage)})`,
          },
        ],
      };
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.tool(
  'browser_get_console_logs',
  'Read console logs and uncaught page errors captured in the tab.',
  {
    tabId: z.string().min(1).describe('Target tab ID'),
    level: z.enum(['all', 'log', 'info', 'warn', 'error', 'debug']).optional(),
    limit: z.number().int().min(1).max(500).optional(),
    clear: z.boolean().optional().describe('Clear buffer after reading'),
  },
  async ({ tabId, level, limit, clear }) => {
    try {
      const params = new URLSearchParams();
      if (level) params.set('level', level);
      if (limit !== undefined) params.set('limit', String(limit));
      if (clear) params.set('clear', 'true');
      const data = await callDaemon('GET', `/tabs/${encodeURIComponent(tabId)}/console?${params.toString()}`);
      return jsonText(data);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.tool(
  'browser_get_network_requests',
  'Read network requests captured in the tab, optionally filtering to failed or >=400 responses.',
  {
    tabId: z.string().min(1).describe('Target tab ID'),
    failedOnly: z.boolean().optional().describe('Only return failed or >=400 HTTP requests'),
    limit: z.number().int().min(1).max(500).optional(),
    clear: z.boolean().optional().describe('Clear buffer after reading'),
  },
  async ({ tabId, failedOnly, limit, clear }) => {
    try {
      const params = new URLSearchParams();
      if (failedOnly) params.set('failedOnly', 'true');
      if (limit !== undefined) params.set('limit', String(limit));
      if (clear) params.set('clear', 'true');
      const data = await callDaemon('GET', `/tabs/${encodeURIComponent(tabId)}/network?${params.toString()}`);
      return jsonText(data);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.tool(
  'browser_evaluate',
  'Evaluate a JavaScript expression or statement inside the page context.',
  {
    tabId: z.string().min(1).describe('Target tab ID'),
    expression: z.string().min(1).describe('JavaScript expression or function body to evaluate'),
  },
  async ({ tabId, expression }) => {
    try {
      const data = await callDaemon('POST', `/tabs/${encodeURIComponent(tabId)}/evaluate`, { expression });
      return jsonText(data);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.tool(
  'browser_wait',
  'Wait for a CSS selector, visible text, or page load state.',
  {
    tabId: z.string().min(1).describe('Target tab ID'),
    selector: z.string().optional().describe('Wait until CSS selector is visible'),
    text: z.string().optional().describe('Wait until text is visible'),
    loadState: z.enum(['load', 'domcontentloaded', 'networkidle']).optional(),
    timeoutMs: z.number().int().min(100).max(60000).optional(),
  },
  async ({ tabId, selector, text, loadState, timeoutMs }) => {
    try {
      const data = await callDaemon('POST', `/tabs/${encodeURIComponent(tabId)}/wait`, {
        selector,
        text,
        loadState,
        timeoutMs,
      });
      return jsonText(data);
    } catch (err) {
      return errorResult(err);
    }
  },
);

server.tool(
  'browser_get_picked_element',
  'Retrieve the most recent element picked by the user via the "Pick Element" button in the IDE browser tab.',
  {
    tabId: z.string().optional().describe('Optional tab ID; omits to return latest picked element across any tab'),
  },
  async ({ tabId }) => {
    try {
      const query = tabId ? `?tabId=${encodeURIComponent(tabId)}` : '';
      const data = await callDaemon<{ element: PickedElement | null }>('GET', `/picked-element${query}`);
      if (!data.element) {
        return jsonText({ element: null, message: 'No element has been picked yet.' });
      }
      const { screenshotBase64, ...metadata } = data.element;
      const content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }> = [
        { type: 'text', text: JSON.stringify(metadata, null, 2) },
      ];
      if (screenshotBase64) {
        content.push({ type: 'image', data: screenshotBase64, mimeType: 'image/png' });
      }
      return { content };
    } catch (err) {
      return errorResult(err);
    }
  },
);

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write('[antigravity-ide-browser/mcp-server] Connected over stdio\n');
}

main().catch((err) => {
  process.stderr.write(`[antigravity-ide-browser/mcp-server] Fatal error: ${String(err)}\n`);
  process.exit(1);
});
