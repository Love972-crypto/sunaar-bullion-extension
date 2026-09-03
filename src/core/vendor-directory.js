import { safeSheetText } from './protocol.js';

function isActiveVendor(rawVendor) {
  const active = rawVendor?.active ?? rawVendor?.Active ?? true;
  const status = safeSheetText(rawVendor?.status ?? rawVendor?.Status, 24).toUpperCase();
  if (active === false || active === 0 || String(active).toLowerCase() === 'false') return false;
  return !status || status === 'ACTIVE';
}

export function sanitizeVendor(rawVendor) {
  if (!rawVendor || typeof rawVendor !== 'object' || !isActiveVendor(rawVendor)) return null;
  const id = safeSheetText(rawVendor.id ?? rawVendor.vendorId ?? rawVendor.vendor_id ?? rawVendor.Vendor_ID, 80);
  const name = safeSheetText(rawVendor.name ?? rawVendor.vendorName ?? rawVendor.vendor_name ?? rawVendor.Vendor_Name, 100);
  if (!id || !name) return null;
  return {
    id,
    code: safeSheetText(rawVendor.code ?? rawVendor.vendorCode ?? rawVendor.vendor_code ?? rawVendor.Vendor_Code, 60),
    name,
  };
}

export function sanitizeVendorDirectory(rawVendors) {
  const unique = new Map();
  for (const rawVendor of Array.from(rawVendors ?? []).slice(0, 1000)) {
    const vendor = sanitizeVendor(rawVendor);
    if (vendor && !unique.has(vendor.id)) unique.set(vendor.id, vendor);
  }
  const vendors = [...unique.values()];
  const names = new Map();
  for (const vendor of vendors) {
    const nameKey = vendor.name.toLocaleLowerCase('en-IN');
    const existing = names.get(nameKey);
    if (existing && existing !== vendor.id) {
      throw new Error(`Duplicate active vendor name: ${vendor.name}. Contact company admin.`);
    }
    names.set(nameKey, vendor.id);
  }
  return vendors.sort((left, right) =>
    left.name.localeCompare(right.name, 'en-IN', { sensitivity: 'base' }) ||
    left.id.localeCompare(right.id));
}

export function findVendorById(vendors, requestedId) {
  const vendorId = safeSheetText(requestedId, 80);
  return sanitizeVendorDirectory(vendors).find((vendor) => vendor.id === vendorId) ?? null;
}
