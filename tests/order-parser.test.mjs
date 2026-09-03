import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanText,
  decimalString,
  intentMatchesCandidate,
  normalizeSide,
  parseArihantRow,
} from '../src/core/order-parser.js';

test('normalizes visible Arihant cell values', () => {
  assert.equal(cleanText('  GOLD\n 995  '), 'GOLD 995');
  assert.equal(normalizeSide(' B '), 'BUY');
  assert.equal(normalizeSide('Sell'), 'SELL');
  assert.equal(decimalString('₹ 7,145.00'), '7145');
});

test('parses a pending BUY row and uses only the hidden exchange order number', () => {
  assert.deepEqual(
    parseArihantRow(['GOLD 995', 'B', '50', '7,145', 'ARH-482910'], 'ARIHANT_PENDING_DOM'),
    {
      source: 'ARIHANT_PENDING_DOM',
      orderId: 'ARH-482910',
      symbol: 'GOLD 995',
      side: 'BUY',
      quantity: '50',
      price: '7145',
      status: 'PENDING',
      confidence: 'HIGH',
      rowFingerprint: 'GOLD995|BUY|50|7145|ARH-482910',
    },
  );
});

test('keeps trade confirmation low-confidence when Arihant exposes no order ID', () => {
  const parsed = parseArihantRow(['SILVER', 'B', '100', '92.75'], 'ARIHANT_TRADES_DOM');
  assert.equal(parsed.orderId, null);
  assert.equal(parsed.confidence, 'LOW');
  assert.equal(parsed.status, 'TRADE');
});

test('matches only a recent BUY intent for the expected destination', () => {
  const now = Date.now();
  const intent = {
    mode: 'PENDING', symbol: 'GOLD 995', quantity: '50', quotedPrice: '7145',
    expiresAt: now + 60_000,
  };
  const candidate = parseArihantRow(['GOLD 995', 'B', '50', '7145', 'ARH-1'], 'ARIHANT_PENDING_DOM');
  assert.equal(intentMatchesCandidate(intent, candidate, now), true);
  assert.equal(intentMatchesCandidate({ ...intent, quotedPrice: '7200' }, candidate, now), false);
  assert.equal(intentMatchesCandidate({ ...intent, expiresAt: now - 1 }, candidate, now), false);
});
