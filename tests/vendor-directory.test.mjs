import test from 'node:test';
import assert from 'node:assert/strict';
import { findVendorById, sanitizeVendorDirectory } from '../src/core/vendor-directory.js';

test('vendor dropdown keeps only unique active rows with safe names', () => {
  const vendors = sanitizeVendorDirectory([
    { vendor_id: 'vendor_2', vendor_code: 'SB-002', vendor_name: 'Zoya Jewels', active: true },
    { id: 'vendor_1', code: 'SB-001', name: 'Lovepreet Chains', active: true },
    { id: 'vendor_3', name: '=Formula Vendor', active: false },
    { id: 'vendor_1', name: 'Duplicate Name', active: true },
    { id: '', name: 'Missing identity' },
  ]);
  assert.deepEqual(vendors, [
    { id: 'vendor_1', code: 'SB-001', name: 'Lovepreet Chains' },
    { id: 'vendor_2', code: 'SB-002', name: 'Zoya Jewels' },
  ]);
  assert.deepEqual(findVendorById(vendors, 'vendor_1'), vendors[0]);
  assert.equal(findVendorById(vendors, 'vendor_missing'), null);
});

test('inactive status rows never enter the vendor selector', () => {
  assert.deepEqual(sanitizeVendorDirectory([
    { id: 'vendor_1', name: 'One', status: 'INACTIVE' },
    { id: 'vendor_2', name: 'Two', status: 'ACTIVE' },
  ]), [{ id: 'vendor_2', code: '', name: 'Two' }]);
});

test('duplicate active display names block ambiguous pairing', () => {
  assert.throws(() => sanitizeVendorDirectory([
    { id: 'vendor_1', name: 'Lovepreet Chains', active: true },
    { id: 'vendor_2', name: '  LOVEPREET   CHAINS ', active: true },
  ]), /Duplicate active vendor name/);
});
