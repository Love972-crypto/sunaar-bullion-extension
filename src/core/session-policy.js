import { safeSheetText } from './protocol.js';

export function sameVendorIdentity(left, right) {
  if (!left || !right) return false;
  const leftId = safeSheetText(left.id, 80);
  const rightId = safeSheetText(right.id, 80);
  const leftCode = safeSheetText(left.code, 60).toUpperCase();
  const rightCode = safeSheetText(right.code, 60).toUpperCase();
  if (leftId && rightId && leftId !== rightId) return false;
  if (leftCode && rightCode && leftCode !== rightCode) return false;
  return Boolean((leftId && rightId) || (leftCode && rightCode));
}

export function requirePendingVendor(outbox, requestedVendor) {
  const items = Array.isArray(outbox) ? outbox : [];
  if (!items.length) return null;

  const owner = {
    id: safeSheetText(items[0]?.envelope?.vendorId, 80),
    code: safeSheetText(items[0]?.envelope?.vendorCode, 60),
    name: safeSheetText(items[0]?.envelope?.vendorName, 100),
  };
  if (!owner.id || items.some((item) => !sameVendorIdentity(owner, {
    id: item?.envelope?.vendorId,
    code: item?.envelope?.vendorCode,
  }))) {
    throw new Error('Pending records contain mixed or incomplete vendor identities. Contact company admin before continuing.');
  }
  if (!sameVendorIdentity(owner, requestedVendor)) {
    throw new Error('Pending records belong to another vendor. Select the same vendor and sync them first.');
  }
  return owner;
}

export function reconcileDeviceSequence(localValue, collectorValue) {
  const local = Number(localValue ?? 0);
  const collector = Number(collectorValue ?? 0);
  if (!Number.isSafeInteger(local) || local < 0 ||
      !Number.isSafeInteger(collector) || collector < 0) {
    throw new Error('Device sequence is invalid. Contact company admin before continuing.');
  }
  return Math.max(local, collector);
}

export function inspectPersistedSession(session, now = Date.now()) {
  if (session === undefined || session === null) return { state: 'EMPTY' };
  if (!session || typeof session !== 'object' || Array.isArray(session)) return { state: 'CORRUPT' };

  const token = typeof session.token === 'string' ? session.token.trim() : '';
  const vendorId = safeSheetText(session.vendor?.id, 80);
  const vendorName = safeSheetText(session.vendor?.name, 100);
  const expiresAtMs = Date.parse(session.expiresAt ?? '');
  if (token.length < 24 || !vendorId || !vendorName || !Number.isFinite(expiresAtMs) ||
      (session.expired !== undefined && typeof session.expired !== 'boolean')) {
    return { state: 'CORRUPT' };
  }
  const expiresAt = new Date(expiresAtMs).toISOString();
  if (session.expired === true || expiresAtMs <= now) return { state: 'EXPIRED', expiresAt };
  return { state: 'ACTIVE', expiresAt };
}
