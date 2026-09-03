import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inspectPersistedSession,
  reconcileDeviceSequence,
  requirePendingVendor,
  sameVendorIdentity,
} from '../src/core/session-policy.js';

function pending(vendorId, vendorCode) {
  return { envelope: { vendorId, vendorCode } };
}

test('pending outbox permits only the same vendor identity', () => {
  const owner = requirePendingVendor([
    pending('vendor_1', 'SB-001'),
    pending('vendor_1', 'SB-001'),
  ], { id: 'vendor_1', code: 'SB-001' });
  assert.deepEqual(owner, { id: 'vendor_1', code: 'SB-001', name: '' });
  assert.equal(sameVendorIdentity(owner, { id: 'vendor_1', code: 'SB-001' }), true);
  assert.equal(sameVendorIdentity(owner, { id: 'vendor_2', code: 'SB-001' }), false);
  assert.equal(sameVendorIdentity(owner, { id: 'vendor_1', code: 'SB-999' }), false);
});

test('pending outbox blocks a different or mixed vendor', () => {
  assert.throws(
    () => requirePendingVendor([pending('vendor_1', 'SB-001')], { id: 'vendor_2', code: 'SB-002' }),
    /another vendor/,
  );
  assert.throws(
    () => requirePendingVendor([
      pending('vendor_1', 'SB-001'),
      pending('vendor_2', 'SB-002'),
    ], { id: 'vendor_1', code: 'SB-001' }),
    /mixed or incomplete/,
  );
});

test('reconciles local sequence with the collector without moving backwards', () => {
  assert.equal(reconcileDeviceSequence(12, 9), 12);
  assert.equal(reconcileDeviceSequence(3, 17), 17);
  assert.throws(() => reconcileDeviceSequence('bad', 1), /Device sequence is invalid/);
  assert.throws(() => reconcileDeviceSequence(1, -1), /Device sequence is invalid/);
});

test('persisted pairing is active, expired, empty or blocking-corrupt', () => {
  const now = Date.parse('2026-08-24T10:00:00.000Z');
  const valid = {
    token: 'token-with-at-least-twenty-four-characters',
    vendor: { id: 'vendor_1', name: 'Lovepreet Chains' },
    expiresAt: '2026-08-24T11:00:00.000Z',
    expired: false,
  };
  assert.equal(inspectPersistedSession(null, now).state, 'EMPTY');
  assert.equal(inspectPersistedSession(valid, now).state, 'ACTIVE');
  assert.equal(inspectPersistedSession({ ...valid, expiresAt: '2026-08-24T09:00:00.000Z' }, now).state, 'EXPIRED');
  assert.equal(inspectPersistedSession({ ...valid, expired: true }, now).state, 'EXPIRED');
  assert.equal(inspectPersistedSession({ ...valid, expiresAt: 'not-a-date' }, now).state, 'CORRUPT');
  assert.equal(inspectPersistedSession({ ...valid, vendor: { id: '', name: '' } }, now).state, 'CORRUPT');
  assert.equal(inspectPersistedSession('broken', now).state, 'CORRUPT');
});
