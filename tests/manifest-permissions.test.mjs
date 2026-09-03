import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('navigation retry uses an exact content script and no broad browser permission', async () => {
  const manifest = JSON.parse(await readFile(new URL('../public/manifest.json', import.meta.url), 'utf8'));
  const navigationProbe = manifest.content_scripts.find((entry) =>
    entry.js.length === 1 && entry.js[0] === 'navigation-ready.js');
  const successProbe = manifest.content_scripts.find((entry) =>
    entry.js.length === 1 && entry.js[0] === 'arihant-success-probe.js');

  assert.ok(navigationProbe);
  assert.equal(navigationProbe.run_at, 'document_start');
  assert.deepEqual(navigationProbe.matches, [
    'https://www.arihantspot.in/LiveRates.html*',
    'https://arihantspot.in/LiveRates.html*',
  ]);
  assert.ok(successProbe);
  assert.equal(successProbe.run_at, 'document_start');
  assert.equal(successProbe.world, 'MAIN');
  assert.deepEqual(successProbe.matches, [
    'https://www.arihantspot.in/www/BuySell.htm*',
    'https://arihantspot.in/www/BuySell.htm*',
  ]);
  assert.equal(manifest.permissions.includes('tabs'), false);
  assert.equal(manifest.permissions.includes('webNavigation'), false);
  assert.equal(manifest.permissions.includes('webRequest'), false);
  assert.equal(manifest.host_permissions.includes('<all_urls>'), false);
  assert.deepEqual(manifest.host_permissions, [
    'https://n8n-a1nf.srv1541408.hstgr.cloud/*',
  ]);
});
