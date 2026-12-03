import { execFileSync, execSync } from 'node:child_process';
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

function printHelp() {
  console.log(`Usage: node scripts/install-local.mjs [options]

Options:
  --ide=antigravity|code|both  Target IDE(s) for VSIX installation (default: auto-detect Antigravity IDE, fallback to VS Code)
  --skip-vsix                  Only install the Antigravity plugin and runtime config
  --help                       Show this help message
`);
}

function parseArgs(argv) {
  let ide = 'auto';
  let skipVsix = false;

  for (const arg of argv) {
    if (arg === '--help' || arg === '-h') {
      printHelp();
      process.exit(0);
    } else if (arg === '--skip-vsix') {
      skipVsix = true;
    } else if (arg.startsWith('--ide=')) {
      const value = arg.slice('--ide='.length).toLowerCase();
      if (!['antigravity', 'code', 'both', 'auto'].includes(value)) {
        throw new Error(`Invalid --ide value "${value}". Expected antigravity, code, or both.`);
      }
      ide = value;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return { ide, skipVsix };
}

function assertExists(filePath, hint) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing required build artifact: ${filePath}. ${hint}`);
  }
}

function findInPath(names) {
  const pathEnv = process.env.PATH || '';
  const dirs = pathEnv.split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    for (const name of names) {
      const full = path.join(dir, name);
      if (fs.existsSync(full)) {
        return full;
      }
    }
  }
  return null;
}

function findAntigravityIdeCli() {
  const platform = process.platform;
  const candidates = [];
  if (platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    candidates.push(path.join(localAppData, 'Programs', 'Antigravity IDE', 'bin', 'antigravity-ide.cmd'));
    const onPath = findInPath(['antigravity-ide.cmd', 'antigravity-ide.exe', 'antigravity-ide']);
    if (onPath) candidates.push(onPath);
  } else if (platform === 'darwin') {
    candidates.push('/Applications/Antigravity IDE.app/Contents/Resources/app/bin/antigravity-ide');
    candidates.push(path.join(os.homedir(), 'Applications', 'Antigravity IDE.app', 'Contents', 'Resources', 'app', 'bin', 'antigravity-ide'));
    const onPath = findInPath(['antigravity-ide']);
    if (onPath) candidates.push(onPath);
  } else {
    const onPath = findInPath(['antigravity-ide']);
    if (onPath) candidates.push(onPath);
    candidates.push('/usr/bin/antigravity-ide', '/usr/local/bin/antigravity-ide');
  }
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function findVsCodeCli() {
  const platform = process.platform;
  const candidates = [];
  if (platform === 'win32') {
    const onPath = findInPath(['code.cmd', 'code.exe', 'code']);
    if (onPath) candidates.push(onPath);
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    candidates.push(path.join(localAppData, 'Programs', 'Microsoft VS Code', 'bin', 'code.cmd'));
  } else if (platform === 'darwin') {
    candidates.push('/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code');
    candidates.push(path.join(os.homedir(), 'Applications', 'Visual Studio Code.app', 'Contents', 'Resources', 'app', 'bin', 'code'));
    const onPath = findInPath(['code']);
    if (onPath) candidates.push(onPath);
  } else {
    const onPath = findInPath(['code']);
    if (onPath) candidates.push(onPath);
    candidates.push('/usr/bin/code', '/usr/local/bin/code');
  }
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function installVsixWithCli(label, cliPath) {
  console.log(`Installing VSIX into ${label} via ${cliPath}...`);
  try {
    const output =
      process.platform === 'win32'
        ? execSync(`"${cliPath}" --install-extension "${vsixPath}" --force`, { encoding: 'utf8' })
        : execFileSync(cliPath, ['--install-extension', vsixPath, '--force'], { encoding: 'utf8' });
    if (output.trim()) console.log(output.trim());
    return true;
  } catch (err) {
    const stdout = typeof err?.stdout === 'string' ? err.stdout : '';
    const stderr = typeof err?.stderr === 'string' ? err.stderr : '';
    // Antigravity IDE CLI occasionally aborts during Node ESM teardown after printing success.
    if (stdout.includes('was successfully installed')) {
      if (stdout.trim()) console.log(stdout.trim());
      return true;
    }
    console.warn(`Warning: Failed to install VSIX into ${label}: ${stderr || err.message}`);
    return false;
  }
}

const { ide, skipVsix } = parseArgs(process.argv.slice(2));

assertExists(daemonScript, 'Run "npm run build" first.');
assertExists(mcpScript, 'Run "npm run build" first.');
if (!skipVsix) {
  assertExists(vsixPath, 'Run "npm run package:vsix" first.');
}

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

// 3. Install .vsix extension into Antigravity IDE and/or VS Code
if (!skipVsix) {
  const targets = [];
  const agyCli = findAntigravityIdeCli();
  const codeCli = findVsCodeCli();

  if (ide === 'antigravity') {
    if (agyCli) targets.push({ label: 'Antigravity IDE', cli: agyCli });
  } else if (ide === 'code') {
    if (codeCli) targets.push({ label: 'VS Code', cli: codeCli });
  } else if (ide === 'both') {
    if (agyCli) targets.push({ label: 'Antigravity IDE', cli: agyCli });
    if (codeCli) targets.push({ label: 'VS Code', cli: codeCli });
  } else {
    if (agyCli) {
      targets.push({ label: 'Antigravity IDE', cli: agyCli });
    } else if (codeCli) {
      targets.push({ label: 'VS Code', cli: codeCli });
    }
  }

  if (targets.length === 0) {
    console.warn(`No Antigravity IDE or VS Code CLI found on this machine. Install manually:\n  ${vsixPath}`);
  } else {
    let anyInstalled = false;
    for (const t of targets) {
      if (installVsixWithCli(t.label, t.cli)) {
        anyInstalled = true;
      }
    }
    if (!anyInstalled) {
      process.exitCode = 1;
    }
  }
}

console.log(`
Next steps:
  1. Reload your IDE window once (Ctrl+Shift+P / Cmd+Shift+P -> "Developer: Reload Window").
  2. Click the Globe icon in the Activity Bar or press Ctrl+Alt+B (Cmd+Alt+B on macOS) to manage browser tabs.
  3. Ask your Antigravity agent to open any URL or localhost dev server — it will use ide-browser automatically.
`);
