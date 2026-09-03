import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('production pairing uses a sheet-driven vendor list and no entered credentials', async () => {
  const [background, popup, api] = await Promise.all([
    readFile(new URL('../src/background/index.js', import.meta.url), 'utf8'),
    readFile(new URL('../src/popup/App.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../src/lib/extension.js', import.meta.url), 'utf8'),
  ]);
  assert.match(background, /kind: 'LIST_VENDORS'/);
  assert.match(background, /kind: 'PAIR_DEVICE'/);
  assert.match(background, /vendorId: selectedVendor\.id/);
  assert.match(background, /publicKeyJwk: identity\.publicKeyJwk/);
  assert.match(background, /client: AUTH_CLIENT/);
  assert.match(background, /DEVICE_NOT_APPROVED/);
  assert.match(background, /approvalCode: identity\.deviceId/);
  assert.match(background, /expiresAtMs <= Date\.now\(\)/);
  assert.match(background, /SECURE_STORAGE_CORRUPT/);
  assert.doesNotMatch(background, /payload\?\.pin|vendorCode,\s*pin|AUTH_LOGIN/);
  assert.match(popup, /<select value=\{vendorId\}/);
  assert.match(popup, /Admin approval required/);
  assert.match(popup, /SecureStorageErrorScreen/);
  assert.doesNotMatch(popup, /type="password"|autoComplete="current-password"/);
  assert.match(api, /PAIR_VENDOR/);
  assert.doesNotMatch(api, /AUTH_LOGIN|AUTH_LOGOUT/);
});

test('production UI no longer exposes the separate secure-test ledger feature', async () => {
  const source = await readFile(new URL('../src/popup/App.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /SEND_TEST_ORDER|Test_Orders|Send secure test/);
});
