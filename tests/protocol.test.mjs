import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAttemptEnvelope, CHROME_ATTEMPT_SOURCE } from '../src/core/attempt-protocol.js';
import {
  canonicalJson,
  safeSheetText,
  sanitizeCandidate,
  sha256Base64Url,
} from '../src/core/protocol.js';

test('canonical JSON is deterministic', () => {
  assert.equal(canonicalJson({ z: 1, a: { y: 2, x: 3 } }), '{"a":{"x":3,"y":2},"z":1}');
});

test('neutralizes spreadsheet formulas', () => {
  assert.equal(safeSheetText('=IMPORTXML("x")'), "'=IMPORTXML(\"x\")");
  assert.equal(safeSheetText('GOLD 995'), 'GOLD 995');
});

test('candidate sanitizer drops unapproved sources and strips extra properties', () => {
  assert.equal(sanitizeCandidate({ source: 'UNKNOWN', side: 'BUY', quantity: '1', price: '10' }), null);
  const safe = sanitizeCandidate({
    source: 'ARIHANT_PENDING_DOM', orderId: 'A-1', symbol: 'GOLD', side: 'BUY',
    quantity: '1', price: '4062', ledgerIndex: 0, cookie: 'must-not-pass', rowFingerprint: 'x',
  });
  assert.equal(safe.orderId, 'A-1');
  assert.equal(safe.ledgerIndex, 0);
  assert.equal('cookie' in safe, false);
  assert.equal(sanitizeCandidate({
    source: 'ARIHANT_TRADES_DOM', symbol: 'GOLD', side: 'BUY', quantity: '1', price: '4062',
  }), null);
});

test('hashing produces stable URL-safe IDs', async () => {
  const first = await sha256Base64Url('same-event');
  const second = await sha256Base64Url('same-event');
  assert.equal(first, second);
  assert.match(first, /^[A-Za-z0-9_-]+$/);
});

function attemptFixture(overrides = {}) {
  return buildAttemptEnvelope({
    vendor: { id: 'vendor_024', code: '', name: 'Lovepreet Chains' },
    deviceId: 'dev_123456789',
    sequence: overrides.sequence ?? 42,
    eventId: overrides.eventId ?? 'evt_12345678-1234-1234-1234-123456789abc',
    intent: {
      attemptId: 'att_12345678-1234-1234-1234-123456789abc',
      symbol: 'GOLD 995',
      scripCode: 'GOLD995',
      quantity: '50',
      quotedPrice: '7145',
      mode: 'MARKET',
      attemptedAt: '2026-08-24T10:15:00.000Z',
      ...overrides.intent,
    },
    status: overrides.status ?? 'ATTEMPTED',
    errorMessage: overrides.errorMessage,
    candidate: overrides.candidate,
    capturedAt: '2026-08-24T10:15:01.000Z',
  });
}

test('builds signed-payload data for one vendor attempt lifecycle', () => {
  const attempted = attemptFixture();
  const failed = attemptFixture({
    eventId: 'evt_error_12345678-1234-1234-1234-12345678',
    sequence: 43,
    status: 'ERROR',
    errorMessage: '=Insufficient margin',
  });
  const confirmed = attemptFixture({
    eventId: 'evt_confirmed_12345678-1234-1234-12345678',
    sequence: 44,
    status: 'CONFIRMED',
    candidate: {
      orderId: 'ARI-101', symbol: 'GOLD 995', quantity: '50', price: '7146',
      confidence: 'HIGH', source: 'ARIHANT_PENDING_DOM', observedAt: '2026-08-24T10:15:05.000Z',
    },
  });

  assert.equal(attempted.source, CHROME_ATTEMPT_SOURCE);
  assert.equal(attempted.vendorName, 'Lovepreet Chains');
  assert.equal(attempted.attempt.status, 'ATTEMPTED');
  assert.equal(failed.attempt.attemptId, attempted.attempt.attemptId);
  assert.notEqual(failed.eventId, attempted.eventId);
  assert.equal(failed.attempt.errorMessage, "'=Insufficient margin");
  assert.equal(confirmed.attempt.status, 'CONFIRMED');
  assert.equal(confirmed.attempt.orderId, 'ARI-101');
  assert.equal(confirmed.attempt.quotedPrice, '7146');
  assert.equal(confirmed.pagePath, '/www/BuySell.htm');
});

test('attempt events reject malformed identity, time and empty errors', () => {
  assert.throws(() => attemptFixture({ eventId: 'bad' }), /invalid/);
  assert.throws(() => attemptFixture({ intent: { attemptId: 'bad' } }), /invalid/);
  assert.throws(() => attemptFixture({ intent: { attemptedAt: 'not-a-time' } }), /invalid/);
  assert.throws(() => attemptFixture({ status: 'ERROR', errorMessage: '' }), /invalid/);
  assert.throws(() => attemptFixture({ status: 'SUCCESS' }), /invalid/);
});
