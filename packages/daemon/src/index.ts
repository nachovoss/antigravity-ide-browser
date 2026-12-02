import { startDaemonServer } from './server.js';
import { removeDaemonInfo } from './state.js';

async function main(): Promise<void> {
  const { port, stop } = await startDaemonServer();
  process.stderr.write(`[antigravity-ide-browser/daemon] Listening on 127.0.0.1:${port} (pid=${process.pid})\n`);

  process.on('SIGINT', () => {
    void stop();
  });
  process.on('SIGTERM', () => {
    void stop();
  });
  process.on('exit', () => {
    removeDaemonInfo(process.pid);
  });
}

main().catch((err) => {
  process.stderr.write(`[antigravity-ide-browser/daemon] Fatal startup error: ${String(err)}\n`);
  removeDaemonInfo(process.pid);
  process.exit(1);
});
