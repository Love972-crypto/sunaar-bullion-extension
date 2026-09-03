import test from 'node:test';
import assert from 'node:assert/strict';
import { unwrapRuntimeResponse } from '../src/content/runtime-message.js';

test('unwraps the successful background response used by Arihant content scripts', () => {
  const data = { trackingAllowed: true };
  assert.equal(unwrapRuntimeResponse({ ok: true, data }), data);
});

test('fails closed for missing and unsuccessful runtime responses', () => {
  assert.equal(unwrapRuntimeResponse(undefined), null);
  assert.equal(unwrapRuntimeResponse({ ok: false, data: { trackingAllowed: true } }), null);
  assert.equal(unwrapRuntimeResponse({ ok: true }), null);
});
