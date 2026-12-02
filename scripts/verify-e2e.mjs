import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const mcpScript = path.join(repoRoot, 'packages', 'mcp-server', 'dist', 'index.js');
const daemonScript = path.join(repoRoot, 'packages', 'daemon', 'dist', 'index.js');
const daemonFile = path.join(os.homedir(), '.gemini', 'antigravity-ide-browser', 'daemon.json');

function startTestServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/api/fail') {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'simulated failure' }));
        return;
      }
      if (req.url === '/cookie-check') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<!doctype html><html><body><div id="cookies"></div><script>document.getElementById("cookies").textContent = document.cookie || "none";</script></body></html>');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<!doctype html>
<html>
<head><title>IDE Browser E2E Fixture</title></head>
<body>
  <h1>E2E Fixture</h1>
  <label for="name-input">Name</label>
  <input id="name-input" type="text" placeholder="Enter name" />
  <button id="submit-btn" onclick="handleSubmit()">Submit</button>
  <div id="result">waiting</div>
  <script>
    document.cookie = 'ide_session=persisted_123; path=/';
    console.log('fixture-log-ready');
    console.error('fixture-error-test');
    fetch('/api/fail').catch(() => {});
    function handleSubmit() {
      const val = document.getElementById('name-input').value;
      document.getElementById('result').textContent = 'submitted:' + val;
    }
  </script>
</body>
</html>`);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function parseJsonContent(result) {
  assert.ok(!result.isError, `Tool returned error: ${JSON.stringify(result)}`);
  const textBlock = result.content.find((c) => c.type === 'text');
  assert.ok(textBlock, 'Expected text block in tool result');
  return JSON.parse(textBlock.text);
}

async function main() {
  const { server: testServer, port: testPort } = await startTestServer();
  const baseUrl = `http://127.0.0.1:${testPort}`;

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [mcpScript],
    env: {
      ...process.env,
      IDE_BROWSER_DAEMON_SCRIPT: daemonScript,
    },
    stderr: 'pipe',
  });

  const client = new Client({ name: 'e2e-verifier', version: '0.1.0' });

  let daemonPidToShutdown = null;
  let daemonInfo = null;

  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    console.log(`Registered MCP tools: ${tools.length}`);
    assert.equal(tools.length, 18, `Expected 18 tools, got ${tools.length}`);

    // 1. Open persistent tab
    const openRes = parseJsonContent(
      await client.callTool({ name: 'browser_open_tab', arguments: { url: baseUrl } }),
    );
    const tabId = openRes.id;
    assert.ok(tabId, 'Expected tab id');
    console.log(`Opened persistent tab ${tabId} -> ${openRes.url}`);

    // Read daemon info for WS verification
    daemonInfo = JSON.parse(fs.readFileSync(daemonFile, 'utf8'));
    daemonPidToShutdown = daemonInfo.pid;

    // 2. Snapshot & interact via [eN] refs
    const snap = await client.callTool({ name: 'browser_snapshot', arguments: { tabId } });
    const snapText = snap.content[0].text;
    assert.ok(snapText.includes('[e1] textbox'), `Snapshot missing textbox ref:\n${snapText}`);
    assert.ok(snapText.includes('[e2] button'), `Snapshot missing button ref:\n${snapText}`);

    await client.callTool({
      name: 'browser_type',
      arguments: { tabId, ref: 'e1', text: 'Antigravity', clear: true },
    });
    await client.callTool({
      name: 'browser_click',
      arguments: { tabId, ref: 'e2' },
    });

    const evalRes = parseJsonContent(
      await client.callTool({
        name: 'browser_evaluate',
        arguments: { tabId, expression: 'document.getElementById("result").textContent' },
      }),
    );
    assert.equal(evalRes.value, 'submitted:Antigravity');
    console.log('Verified ref-based type + click DOM mutation');

    // 3. Screenshot (valid PNG header)
    const shotRes = await client.callTool({
      name: 'browser_screenshot',
      arguments: { tabId },
    });
    const imgBlock = shotRes.content.find((c) => c.type === 'image');
    assert.ok(imgBlock, 'Expected image block from browser_screenshot');
    const pngBuf = Buffer.from(imgBlock.data, 'base64');
    assert.equal(pngBuf.subarray(0, 4).toString('hex'), '89504e47', 'Expected valid PNG signature');
    console.log(`Verified PNG screenshot (${pngBuf.length} bytes)`);

    // 4. Console & Network inspection
    await client.callTool({ name: 'browser_wait', arguments: { tabId, timeoutMs: 400 } });
    const logs = parseJsonContent(
      await client.callTool({ name: 'browser_get_console_logs', arguments: { tabId } }),
    );
    assert.ok(logs.logs.some((l) => l.text.includes('fixture-log-ready')), 'Expected console.log capture');
    assert.ok(logs.logs.some((l) => l.level === 'error' && l.text.includes('fixture-error-test')), 'Expected console.error capture');

    const net = parseJsonContent(
      await client.callTool({
        name: 'browser_get_network_requests',
        arguments: { tabId, failedOnly: true },
      }),
    );
    assert.ok(net.requests.some((r) => r.url.includes('/api/fail') && r.status === 500), 'Expected failed /api/fail capture');
    console.log('Verified console and failed network capture');

    // 5. WebSocket screencast frame + Pick Element flow
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${daemonInfo.port}/ws?token=${encodeURIComponent(daemonInfo.token)}`);
      let gotFrame = false;
      let pickedReceived = false;
      const timeout = setTimeout(() => {
        ws.close();
        reject(new Error(`WS verification timed out (gotFrame=${gotFrame}, picked=${pickedReceived})`));
      }, 10000);

      ws.on('open', () => {
        ws.send(JSON.stringify({ type: 'subscribe_tab', tabId }));
        ws.send(JSON.stringify({ type: 'reload', tabId }));
      });

      ws.on('message', (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'frame' && msg.tabId === tabId && !gotFrame) {
          const jpeg = Buffer.from(msg.data, 'base64');
          assert.equal(jpeg[0], 0xff);
          assert.equal(jpeg[1], 0xd8);
          gotFrame = true;
          console.log(`Verified live JPEG screencast frame (${jpeg.length} bytes)`);

          // Trigger pick mode and click on heading/button area
          ws.send(JSON.stringify({ type: 'pick_mode', tabId, enabled: true }));
          setTimeout(() => {
            ws.send(
              JSON.stringify({
                type: 'mouse',
                tabId,
                mouse: { type: 'mousePressed', x: 60, y: 40, button: 'left', clickCount: 1 },
              }),
            );
          }, 150);
        }
        if (msg.type === 'element_picked' && msg.tabId === tabId) {
          pickedReceived = true;
          clearTimeout(timeout);
          ws.close();
          resolve();
        }
      });

      ws.on('error', (err) => {
        clearTimeout(timeout);
        reject(err);
      });
    });

    const picked = await client.callTool({ name: 'browser_get_picked_element', arguments: { tabId } });
    const pickedMeta = parseJsonContent(picked);
    assert.ok(pickedMeta.cssSelector, 'Expected cssSelector in picked element');
    console.log(`Verified Pick Element flow (${pickedMeta.cssSelector})`);

    // 6. Ephemeral tab cookie isolation
    const ephTab = parseJsonContent(
      await client.callTool({
        name: 'browser_open_tab',
        arguments: { url: `${baseUrl}/cookie-check`, ephemeral: true },
      }),
    );
    const ephCookies = parseJsonContent(
      await client.callTool({
        name: 'browser_evaluate',
        arguments: { tabId: ephTab.id, expression: 'document.getElementById("cookies").textContent' },
      }),
    );
    assert.equal(ephCookies.value, 'none', 'Expected ephemeral tab to have isolated cookies');
    console.log('Verified ephemeral tab cookie isolation');

    await client.callTool({ name: 'browser_close_tab', arguments: { tabId } });
    await client.callTool({ name: 'browser_close_tab', arguments: { tabId: ephTab.id } });
    console.log('ALL E2E CHECKS PASSED');
  } finally {
    await client.close().catch(() => {});
    if (daemonInfo && daemonPidToShutdown) {
      await fetch(`http://127.0.0.1:${daemonInfo.port}/shutdown`, {
        method: 'POST',
        headers: { 'x-ide-browser-token': daemonInfo.token },
      }).catch(() => {});
    }
    testServer.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
