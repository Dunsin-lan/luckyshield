// Helpers for our tests: they start and stop Cloudflare's own program on this computer.
import { spawn, spawnSync } from 'node:child_process';
import { dirname } from 'node:path';

const root = dirname(import.meta.dirname);

export function wrangler(cwd, args) {
  const program = `${root}/node_modules/wrangler/bin/wrangler.js`;
  const env = { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' };
  const all = [program, ...args, '--ip', '127.0.0.1', '--inspector-port', '0'];
  return spawn(process.execPath, all, { cwd, env, stdio: 'ignore' });
}
/** On Windows, stopping a program leaves the programs that it started. */
export function stop(program) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(program.pid), '/T', '/F']);
  else program.kill();
}
export async function until(check) {
  for (let i = 0; i < 300; i++) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error('This took too long.');
}
/** Whether our service answers there. Cloudflare's own messages are not JSON. */
export const answers = (place) =>
  fetch(`${place}/api/x`, { signal: AbortSignal.timeout(1500) }).then(
    (response) => response.headers.get('content-type') === 'application/json',
    () => false,
  );
