import react from '@vitejs/plugin-react';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const testPort = Number(process.env.TEST_PORT ?? 18546);

/** The setup page on this computer saves the addresses of the new contracts here. */
const saveAddresses: Plugin = {
  name: 'save-addresses',
  configureServer(server) {
    server.middlewares.use('/setup/save', (request, response) => {
      let text = '';
      request.on('data', (part) => (text += part));
      request.on('end', () => {
        // Another website that is open in the same browser must not be able to change the addresses.
        const isOurs = request.method === 'POST' && request.headers.origin === 'http://localhost:5190';
        const [, cards, usdt] = /^\{"cards":"(0x[0-9a-fA-F]{40})","usdt":"(0x[0-9a-fA-F]{40})"\}$/.exec(text) ?? [];
        if (!isOurs || !cards) return response.writeHead(400).end();
        const file = fileURLToPath(new URL('src/deployed.json', import.meta.url));
        writeFileSync(file, `${JSON.stringify({ cards, usdt }, null, 2)}\n`);
        response.end();
      });
    });
  },
};

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react(), saveAddresses],
  server: { port: 5190, strictPort: true, proxy: { '/api': 'http://127.0.0.1:18645' } },
  test: {
    environment: 'jsdom',
    env: { VITE_LOCAL_RPC: `http://127.0.0.1:${testPort}`, VITE_SERVICE: `http://127.0.0.1:${testPort + 100}` },
    include: ['test/**/*.test.{ts,tsx}'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
