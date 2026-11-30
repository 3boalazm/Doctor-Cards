// Starts the production build for browser E2E on an isolated, empty store. Run `next build` first
// (`npm run test:e2e` does both). All configuration arrives through the environment set in playwright.config.ts.
import { spawn } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';

const dataDir = process.env.DC_DATA_DIR;
if (dataDir && process.env.DC_E2E_WIPE !== '0') { // only the primary server prepares the shared directory
  await rm(dataDir, { recursive: true, force: true });
  await mkdir(dataDir, { recursive: true });
}
const child = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', '--hostname', '127.0.0.1', '--port', process.env.PORT], { stdio: 'inherit', env: process.env });
const stop = () => { if (child.exitCode === null) child.kill('SIGTERM'); };
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.on('exit', stop);
child.on('exit', (code) => process.exit(code ?? 0));
