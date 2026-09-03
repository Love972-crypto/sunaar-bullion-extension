import test from 'node:test';
import assert from 'node:assert/strict';
import {
  expectedLedgerForMode,
  intentCanUseLedger,
  isNewestLedgerCandidate,
  ledgerSourceForPath,
} from '../src/core/verification-policy.js';

test('maps market and pending clicks to the exact Arihant confirmation ledgers', () => {
  assert.deepEqual(expectedLedgerForMode('MARKET'), {
    source: 'ARIHANT_TRADES_DOM',
    path: '/www/Trades.htm',
  });
  assert.deepEqual(expectedLedgerForMode('PENDING'), {
    source: 'ARIHANT_PENDING_DOM',
    path: '/www/Orders.htm',
  });
  assert.equal(ledgerSourceForPath('/www/Trades.htm'), 'ARIHANT_TRADES_DOM');
  assert.equal(ledgerSourceForPath('/www/orders.htm'), 'ARIHANT_PENDING_DOM');
  assert.equal(ledgerSourceForPath('/www/BuySell.htm'), '');
});

test('accepts confirmation only from the original tab and expected ledger', () => {
  const now = 1_000_000;
  const intent = {
    mode: 'PENDING', originTabId: 42, expiresAt: now + 60_000,
    attemptedAt: new Date(now - 2_000).toISOString(),
    successConfirmedAt: new Date(now - 1_000).toISOString(),
  };
  const expected = {
    tabId: 42,
    source: 'ARIHANT_PENDING_DOM',
    pathname: '/www/Orders.htm',
    referrerPath: '/www/BuySell.htm',
  };

  assert.equal(intentCanUseLedger(intent, expected, now), true);
  assert.equal(intentCanUseLedger(intent, { ...expected, tabId: 41 }, now), false);
  assert.equal(intentCanUseLedger(intent, { ...expected, source: 'ARIHANT_TRADES_DOM' }, now), false);
  assert.equal(intentCanUseLedger(intent, { ...expected, pathname: '/www/Trades.htm' }, now), false);
  assert.equal(intentCanUseLedger(intent, { ...expected, referrerPath: '/LiveRates.html' }, now), false);
  assert.equal(intentCanUseLedger({ ...intent, successConfirmedAt: undefined }, expected, now), false);
});

test('rejects expired verification intents', () => {
  const now = 1_000_000;
  const context = {
    tabId: 7,
    source: 'ARIHANT_TRADES_DOM',
    pathname: '/www/Trades.htm',
    referrerPath: '/www/BuySell.htm',
  };
  assert.equal(intentCanUseLedger({
    mode: 'MARKET',
    originTabId: 7,
    expiresAt: now,
    attemptedAt: new Date(now - 2_000).toISOString(),
    successConfirmedAt: new Date(now - 1_000).toISOString(),
  }, context, now), false);
});

test('accepts only the newest parsed Arihant ledger row', () => {
  assert.equal(isNewestLedgerCandidate({ ledgerIndex: 0 }), true);
  assert.equal(isNewestLedgerCandidate({ ledgerIndex: 1 }), false);
  assert.equal(isNewestLedgerCandidate({}), false);
});
