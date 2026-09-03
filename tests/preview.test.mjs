import test from 'node:test';
import assert from 'node:assert/strict';
import { extensionApi } from '../src/lib/extension.js';

test('preview vendor directory and pairing stay local-only', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    throw new Error('Preview must never call the collector.');
  };

  try {
    const directory = await extensionApi.listVendors();
    assert.equal(directory.vendors.length, 2);
    const after = await extensionApi.pairVendor(directory.vendors[1].id);

    assert.equal(fetchCalled, false);
    assert.equal(after.previewMode, true);
    assert.equal(after.vendor.id, directory.vendors[1].id);
    assert.equal(after.vendor.name, 'Lovepreet Chains');
    assert.equal((await extensionApi.testConnection()).status, 'PREVIEW_ONLY');
    assert.equal((await extensionApi.saveConfig({ authEndpoint: 'preview', eventEndpoint: 'preview' })).previewOnly, true);
  } finally {
    globalThis.fetch = originalFetch;
    await extensionApi.unpairVendor();
  }
});
