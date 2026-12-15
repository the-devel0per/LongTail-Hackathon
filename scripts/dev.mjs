import { spawn } from 'node:child_process';

const isWin = process.platform === 'win32';
const children = [];

function start(name, cmd, args) {
  const child = spawn(cmd, args, {
    stdio: 'inherit',
    shell: isWin,
  });
  child.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[${name}] exited with code ${code}`);
    }
    shutdown();
  });
  children.push(child);
}

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    try {
      child.kill();
    } catch {
      // ignore
    }
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

start('server', 'node', ['server/src/server.mjs']);
start('vite', isWin ? 'npx.cmd' : 'npx', ['vite']);
