// Runs our website and our service side by side in Cloudflare's own program, connected as they are on the internet.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';

import { answers, stop, until, wrangler } from './cloudflare.mjs';

const PORT = 18910;
const site = `http://127.0.0.1:${PORT + 1}`;
const folder = mkdtempSync(join(tmpdir(), 'luckyshield-'));
const programs = [];
after(() => {
  programs.forEach(stop);
  rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

test('gives out the website, which passes requests on to the service', async () => {
  const hosting = join(dirname(import.meta.dirname), 'hosting');
  // The service has no keys here, and says so. Cloudflare's local program does not take the connection from
  // hosting/wrangler.jsonc, so it is repeated here. It also needs two different names.
  const name = 'luckyshield-service';
  programs.push(
    wrangler(import.meta.dirname, ['dev', '--name', name, '--port', String(PORT), '--persist-to', folder]),
    wrangler(hosting, ['pages', 'dev', '--port', String(PORT + 1), '--service', `SERVICE=${name}`]),
  );
  await until(() => answers(site));
  for (const path of ['/', '/giveaway/1']) {
    const response = await fetch(`${site}${path}`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /<title>LuckyShield/);
  }
  const response = await fetch(`${site}/api/boxes`, { method: 'POST', body: '{"hashes":[]}' });
  assert.deepEqual([response.status, await response.json()], [503, { error: 'NotReady' }]);
});
