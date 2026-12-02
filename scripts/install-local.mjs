import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

const daemonScript = path.join(repoRoot, 'packages', 'daemon', 'dist', 'index.js');
const mcpScript = path.join(repoRoot, 'packages', 'mcp-server', 'dist', 'index.js');
const vsixPath = path.join(repoRoot, 'packages', 'vscode-extension', 'antigravity-ide-browser.vsix');
const pluginSrcDir = path.join(repoRoot, 'plugin');

const appDataDir = path.join(os.homedir(), '.gemini', 'antigravity-ide-browser');
const configPath = path.join(appDataDir, 'config.json');
const pluginDestDir = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'ide-browser');

function assertExists(filePath, hint) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing required build artifact: ${filePath}. ${hint}`);
  }
}

assertExists(daemonScript, 'Run "npm run build" first.');
assertExists(mcpScript, 'Run "npm run build" first.');
assertExists(vsixPath, 'Run "npm run package:vsix" first.');

// 1. Write shared runtime config so both the extension and MCP server find the daemon & node binary
fs.mkdirSync(appDataDir, { recursive: true });
fs.writeFileSync(
  configPath,
  JSON.stringify(
    {
      daemonScript,
      nodePath: process.execPath,
    },
    null,
    2,
  ),
  'utf8',
);
console.log(`Wrote runtime config: ${configPath}`);

// 2. Install Antigravity plugin into ~/.gemini/config/plugins/ide-browser/
fs.mkdirSync(pluginDestDir, { recursive: true });
fs.cpSync(pluginSrcDir, pluginDestDir, { recursive: true, force: true });

const installedMcpConfig = {
  mcpServers: {
    ide_browser: {
      command: process.execPath,
      args: [mcpScript],
      env: {
        IDE_BROWSER_DAEMON_SCRIPT: daemonScript,
      },
    },
  },
};

fs.writeFileSync(
  path.join(pluginDestDir, 'mcp_config.json'),
  JSON.stringify(installedMcpConfig, null, 2),
  'utf8',
);
console.log(`Installed Antigravity plugin: ${pluginDestDir}`);

// 3. Install .vsix extension into Antigravity IDE (if installed in standard Windows path)
const antigravityIdeCmd = path.join(
  os.homedir(),
  'AppData',
  'Local',
  'Programs',
  'Antigravity IDE',
  'bin',
  'antigravity-ide.cmd',
);

if (fs.existsSync(antigravityIdeCmd)) {
  console.log(`Installing VSIX into Antigravity IDE: ${vsixPath}`);
  const out = execSync(`"${antigravityIdeCmd}" --install-extension "${vsixPath}" --force`, {
    encoding: 'utf8',
  });
  if (out.trim()) console.log(out.trim());
} else {
  console.warn(`Antigravity IDE CLI not found at ${antigravityIdeCmd}. Install ${vsixPath} manually.`);
}
