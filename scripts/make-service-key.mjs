// Makes a new key for our service and hands it straight to Cloudflare. The key is not shown, and not saved on this
// computer. Only its address is shown, because the contract needs it. Run this once, after the service is at Cloudflare.
import { spawn } from 'node:child_process';
import { dirname } from 'node:path';

import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const root = dirname(import.meta.dirname);
const wrangler = (args, input = '') =>
  new Promise((done) => {
    const program = `${root}/node_modules/wrangler/bin/wrangler.js`;
    const run = spawn(process.execPath, [program, ...args], { cwd: `${root}/service` });
    let text = '';
    run.stdout.on('data', (part) => (text += part));
    run.stderr.on('data', (part) => (text += part));
    run.on('close', (code) => done({ good: code === 0, text }));
    run.stdin.end(input);
  });

const list = await wrangler(['secret', 'list']);
if (!list.good) {
  console.log(`\nCloudflare did not answer. Sign in with "npx wrangler login" first.\n\n${list.text.slice(-600)}`);
  process.exit(1);
}
if (list.text.includes('SERVICE_KEY')) {
  console.log('\nThe service already has a key. A new one would not fit the contract, so I changed nothing.\n');
  process.exit(1);
}
const key = generatePrivateKey();
const saved = await wrangler(['secret', 'put', 'SERVICE_KEY'], key);
if (!saved.good) {
  console.log(`\nCloudflare did not take the key.\n\n${saved.text.replaceAll(key, '(hidden)').slice(-600)}`);
  process.exit(1);
}
console.log(`\nThe service has its own key now. Its address:\n\n${privateKeyToAccount(key).address}\n`);
