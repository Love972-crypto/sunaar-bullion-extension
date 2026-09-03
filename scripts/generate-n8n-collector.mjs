import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { n8nRuntimeCrypto } from './n8n-runtime-crypto.mjs';

const spreadsheetId = '1nfsp6ALl8FKYBW1PHeXwQi0jghja3nO6O9bBPjgoV7g';
const spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;
const sheetCredentialId = String(process.env.SUNAAR_GOOGLE_SHEETS_CREDENTIAL_ID ?? '').trim();
const sheetCredentialName = String(process.env.SUNAAR_GOOGLE_SHEETS_CREDENTIAL_NAME ?? 'Google Sheets account').trim();
const sheetCredential = sheetCredentialId
  ? { id: sheetCredentialId, name: sheetCredentialName || 'Google Sheets account' }
  : null;

function googleCredentialBinding() {
  return sheetCredential ? { credentials: { googleSheetsOAuth2Api: sheetCredential } } : {};
}

const documentId = {
  __rl: true,
  value: spreadsheetId,
  mode: 'id',
  cachedResultName: 'Arihant Goldybike Automation',
  cachedResultUrl: spreadsheetUrl,
};

function sheetName(value) {
  return {
    __rl: true,
    value,
    mode: 'name',
    cachedResultName: value,
    cachedResultUrl: spreadsheetUrl,
  };
}

function schema(names, matching = []) {
  return names.map((id) => ({
    id,
    displayName: id,
    required: false,
    defaultMatch: false,
    display: true,
    type: 'string',
    canBeUsedToMatch: matching.includes(id),
    removed: false,
  }));
}

function googleRead({ id, name, sheet, position }) {
  return {
    parameters: { documentId, sheetName: sheetName(sheet), options: {} },
    type: 'n8n-nodes-base.googleSheets',
    typeVersion: 4.7,
    position,
    id,
    name,
    executeOnce: true,
    alwaysOutputData: true,
    ...googleCredentialBinding(),
  };
}

function googleUpsert({ id, name, sheet, position, names, match, sourceNode }) {
  return {
    parameters: {
      operation: 'appendOrUpdate',
      documentId,
      sheetName: sheetName(sheet),
      columns: {
        mappingMode: 'defineBelow',
        value: Object.fromEntries(names.map((column) => [column, `={{ $('${sourceNode}').first().json.${column} }}`])),
        matchingColumns: [match],
        schema: schema(names, [match]),
        attemptToConvertTypes: true,
        convertFieldsToString: false,
      },
      options: {},
    },
    type: 'n8n-nodes-base.googleSheets',
    typeVersion: 4.7,
    position,
    id,
    name,
    ...googleCredentialBinding(),
  };
}

const liveRateHelpers = String.raw`
const LIVE_QUOTE_MAX_AGE_MS = 3 * 60 * 1000;
const LIVE_QUOTE_FUTURE_TOLERANCE_MS = 60 * 1000;
const IST_OFFSET_MS = 330 * 60 * 1000;
const NON_PURCHASABLE_LIVE_PRODUCTS = new Set(['GOLD', 'USD INR', 'GOLD COST']);

function normalizedLiveText(value, max = 120) {
  return text(value, max).replace(/\s+/g, ' ').toUpperCase();
}

function normalizedScripCode(value) {
  const code = text(value, 80).replace(/^'/, '').toUpperCase();
  return /^[A-Z0-9][A-Z0-9._:-]{0,79}$/.test(code) ? code : '';
}

function productKeyForScrip(code, productName) {
  const productVersion = sha256Base64url(normalizedLiveText(productName, 160)).slice(0, 12);
  return 'ARIHANT:' + code + ':' + productVersion;
}

function canonicalDecimal(value) {
  const number = Number(value);
  return Number.isFinite(number) ? String(number) : '';
}

function explicitProductSizeGrams(productName) {
  const name = normalizedLiveText(productName, 160);
  const matches = [...name.matchAll(/(?:^|[^A-Z0-9])(\d+(?:\.\d+)?)\s*(KG|KGS|GM|GMS|GRAMS?|G)(?=[^A-Z0-9]|$)/g)];
  if (matches.length !== 1) return null;
  const amount = Number(matches[0][1]);
  const rawUnit = matches[0][2];
  const grams = rawUnit === 'KG' || rawUnit === 'KGS' ? amount * 1000 : amount;
  if (!Number.isSafeInteger(grams) || grams <= 0 || grams > 1000000000) return null;
  return grams;
}

function parseLiveRateTimestamp(value) {
  const raw = text(value, 80);
  const formatResult = (millis) => ({
    millis,
    quotedAt: new Date(millis).toISOString(),
    quotedAtIst: new Date(millis + IST_OFFSET_MS).toISOString().slice(0, 19).replace('T', ' '),
  });
  const validClock = (year, month, day, hour, minute, second) => {
    if (![year, month, day, hour, minute, second].every(Number.isInteger)) return false;
    const clock = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    return clock.getUTCFullYear() === year && clock.getUTCMonth() + 1 === month &&
      clock.getUTCDate() === day && clock.getUTCHours() === hour &&
      clock.getUTCMinutes() === minute && clock.getUTCSeconds() === second;
  };
  const to24Hour = (hour, marker) => {
    if (!marker) return hour >= 0 && hour <= 23 ? hour : null;
    if (hour < 1 || hour > 12) return null;
    const upper = marker.toUpperCase();
    if (upper === 'AM') return hour === 12 ? 0 : hour;
    if (upper === 'PM') return hour === 12 ? 12 : hour + 12;
    return null;
  };

  let match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/i.exec(raw);
  if (match) {
    const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
    const parts = [yearText, monthText, dayText, hourText, minuteText, secondText].map(Number);
    if (!validClock(...parts)) return null;
    const fraction = match[7] ? '.' + match[7].slice(0, 3).padEnd(3, '0') : '';
    const normalizedIso = yearText + '-' + monthText + '-' + dayText + 'T' + hourText + ':' +
      minuteText + ':' + secondText + fraction + match[8].toUpperCase();
    const millis = Date.parse(normalizedIso);
    return Number.isFinite(millis) ? formatResult(millis) : null;
  }

  match = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2}))?\s*(AM|PM)?$/i.exec(raw);
  if (match) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const hour = to24Hour(Number(match[4]), match[7]);
    const minute = Number(match[5]);
    const second = Number(match[6] || 0);
    if (hour === null || !validClock(year, month, day, hour, minute, second)) return null;
    return formatResult(Date.UTC(year, month - 1, day, hour, minute, second) - IST_OFFSET_MS);
  }

  match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ ,T]+)(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?\s*(AM|PM)?$/i.exec(raw);
  if (!match) return null;
  // The production Google Sheet locale is US, so slash dates are always M/D/YYYY.
  const month = Number(match[1]);
  const day = Number(match[2]);
  const year = Number(match[3]);
  const hour = to24Hour(Number(match[4]), match[7]);
  const minute = Number(match[5]);
  const second = Number(match[6] || 0);
  if (hour === null || !validClock(year, month, day, hour, minute, second)) return null;
  return formatResult(Date.UTC(year, month - 1, day, hour, minute, second) - IST_OFFSET_MS);
}

function latestLiveProducts(rows, nowMillis = Date.now()) {
  const parsed = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index] ?? {};
    const hasAnyValue = ['Timestamp_IST', 'Scrip_Code', 'Product', 'Sell_Rate']
      .some((column) => text(row[column], 180) !== '');
    if (!hasAnyValue) continue;
    const timestamp = parseLiveRateTimestamp(row.Timestamp_IST);
    if (!timestamp) {
      throw new Error('LIVE_RATE_TIMESTAMP_INVALID');
    }
    parsed.push({ row, rowIndex: index, ...timestamp });
  }
  if (!parsed.length) throw new Error('LIVE_RATES_EMPTY');

  const globalNewestMillis = Math.max(...parsed.map((entry) => entry.millis));
  const age = nowMillis - globalNewestMillis;
  if (age > LIVE_QUOTE_MAX_AGE_MS || age < -LIVE_QUOTE_FUTURE_TOLERANCE_MS) {
    throw new Error('LIVE_RATES_STALE');
  }

  const newestBatch = parsed.filter((entry) => entry.millis === globalNewestMillis);
  const byScrip = new Map();
  const batchFingerprints = new Map();
  const purchasableNameOwners = new Map();
  for (const entry of newestBatch) {
    const code = normalizedScripCode(entry.row.Scrip_Code);
    const productName = text(entry.row.Product, 160).replace(/\s+/g, ' ');
    const normalizedProduct = normalizedLiveText(productName, 160);
    if (!code || !productName) throw new Error('LIVE_RATE_PRODUCT_INVALID');
    if (NON_PURCHASABLE_LIVE_PRODUCTS.has(normalizedProduct)) continue;
    const productSizeGrams = explicitProductSizeGrams(productName);

    const latestPrice = Number(entry.row.Sell_Rate);
    const fingerprint = normalizedProduct + '|' +
      (Number.isFinite(latestPrice) ? canonicalDecimal(latestPrice) : 'INVALID:' + text(entry.row.Sell_Rate, 80));
    const priorFingerprint = batchFingerprints.get(code);
    if (priorFingerprint && priorFingerprint !== fingerprint) {
      throw new Error('LIVE_RATE_BATCH_CONFLICT');
    }
    batchFingerprints.set(code, fingerprint);
    if (!Number.isFinite(latestPrice) || latestPrice <= 0 || latestPrice > 1000000000000) continue;
    const nameOwner = purchasableNameOwners.get(normalizedProduct);
    if (nameOwner && nameOwner !== code) throw new Error('LIVE_PRODUCTS_CONFLICT');
    purchasableNameOwners.set(normalizedProduct, code);
    const product = {
      productKey: productKeyForScrip(code, productName),
      scripCode: code,
      productName,
      ...(productSizeGrams ? { productSizeGrams } : {}),
      latestPrice: canonicalDecimal(latestPrice),
      quotedAt: entry.quotedAt,
      quotedAtIst: entry.quotedAtIst,
      rowIndex: entry.rowIndex,
    };
    const existing = byScrip.get(code);
    if (existing && (existing.productName !== product.productName ||
        existing.latestPrice !== product.latestPrice || existing.quotedAt !== product.quotedAt ||
        existing.quotedAtIst !== product.quotedAtIst)) {
      throw new Error('LIVE_RATE_BATCH_CONFLICT');
    }
    if (!existing) byScrip.set(code, product);
  }
  if (!byScrip.size) throw new Error('LIVE_PRODUCTS_EMPTY');
  return [...byScrip.values()]
    .sort((left, right) => left.rowIndex - right.rowIndex)
    .map(({ rowIndex: ignoredRowIndex, ...product }) => product);
}
`.trim();

const authCode = String.raw`
const request = $('Auth Webhook').first().json;
const body = request.body ?? request;
const headers = request.headers ?? {};
const vendors = $('Read Vendors').all().map((item) => item.json ?? {});
const bindings = $('Read Device Bindings For Pairing').all().map((item) => item.json ?? {});
const liveRates = $('Read Live Rates For Products').all().map((item) => item.json ?? {});
${n8nRuntimeCrypto}

function text(value, max = 120) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

function sheetText(value, max = 120) {
  const clean = text(value, max);
  return /^[=+\-@]/.test(clean) ? "'" + clean : clean;
}

function active(value) {
  return value === true || ['true', 'yes', '1', 'active'].includes(text(value, 16).toLowerCase());
}

function fail(statusCode, message, code = 'AUTH_REJECTED') {
  return [{ json: { authorized: false, pairing: false, statusCode, message, code } }];
}

function normalizedIdentity(value, max = 100) {
  return text(value, max).replace(/\s+/g, '').toUpperCase();
}

function vendorIdFromRow(row) {
  const name = text(row?.Vendor_Name, 100).replace(/\s+/g, ' ');
  const slug = name.normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60)
    .replace(/_+$/g, '');
  return slug ? 'vendor_' + slug + '_001' : '';
}

function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort()
      .map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

${liveRateHelpers}

if (JSON.stringify(body).length > 12000) {
  return fail(413, 'Request is too large.', 'PAYLOAD_TOO_LARGE');
}

const activeVendors = [];
const seenVendorIds = new Set();
const seenVendorNames = new Set();
for (const row of vendors) {
  if (!active(row.Active)) continue;
  const vendorName = text(row.Vendor_Name, 100);
  const vendorId = vendorIdFromRow(row);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(vendorId) || !vendorName) {
    return fail(500, 'Active vendor data is incomplete.', 'VENDOR_STATE_INVALID');
  }
  const key = normalizedIdentity(vendorId, 80);
  const nameKey = vendorName.replace(/\s+/g, ' ').toLowerCase();
  if (seenVendorIds.has(key) || seenVendorNames.has(nameKey)) {
    return fail(500, 'Active vendor IDs and names must be unique.', 'VENDOR_STATE_CONFLICT');
  }
  seenVendorIds.add(key);
  seenVendorNames.add(nameKey);
  activeVendors.push({
    vendor_id: vendorId,
    vendor_name: vendorName,
    active: true,
  });
}
activeVendors.sort((left, right) => left.vendor_name.localeCompare(right.vendor_name, 'en', { sensitivity: 'base' }));

if (body.kind === 'LIST_VENDORS') {
  return [{ json: {
    authorized: true,
    pairing: false,
    statusCode: 200,
    code: 'VENDORS_LISTED',
    response: { vendors: activeVendors },
  } }];
}

if (body.kind === 'GET_LIVE_PRODUCTS') {
  const authHeader = Object.entries(headers)
    .find(([key]) => key.toLowerCase() === 'authorization')?.[1] ?? '';
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(String(authHeader));
  if (!bearerMatch) {
    return fail(401, 'Device token is required.', 'TOKEN_REQUIRED');
  }
  const rawToken = bearerMatch[1].trim();
  if (rawToken.length < 32 || rawToken.length > 256) {
    return fail(401, 'Device session is invalid or expired.', 'SESSION_INVALID');
  }
  const tokenHash = sha256Base64url(rawToken);
  const sessionMatches = bindings.filter((row) => text(row.Token_Hash, 160) === tokenHash);
  if (sessionMatches.length !== 1) {
    return fail(sessionMatches.length ? 500 : 401,
      sessionMatches.length ? 'Device binding is not unique.' : 'Device session is invalid or expired.',
      sessionMatches.length ? 'DEVICE_STATE_CONFLICT' : 'SESSION_INVALID');
  }
  const session = sessionMatches[0];
  const sessionExpiry = Date.parse(session.Expires_At);
  if (!active(session.Active) || !Number.isFinite(sessionExpiry) || sessionExpiry <= Date.now()) {
    return fail(401, 'Device session is invalid or expired.', 'SESSION_INVALID');
  }
  const sessionBindingId = text(session.Binding_ID, 80);
  if (!/^bnd_[A-Za-z0-9_-]{20,60}$/.test(sessionBindingId)) {
    return fail(401, 'Device session must be paired again.', 'SESSION_REPAIR_REQUIRED');
  }
  if (bindings.filter((row) => text(row.Binding_ID, 80) === sessionBindingId).length !== 1) {
    return fail(500, 'Device binding identity is not unique.', 'DEVICE_STATE_CONFLICT');
  }
  const sessionVendorId = text(session.Vendor_ID, 80);
  if (!sessionVendorId) {
    return fail(500, 'Device vendor binding is incomplete.', 'DEVICE_STATE_INVALID');
  }
  const sessionVendorMatches = vendors.filter((row) =>
    active(row.Active) &&
    normalizedIdentity(vendorIdFromRow(row), 80) === normalizedIdentity(sessionVendorId, 80));
  if (sessionVendorMatches.length !== 1 || !text(sessionVendorMatches[0].Vendor_Name, 100)) {
    return fail(500, 'Bound vendor data is missing or ambiguous.',
      sessionVendorMatches.length > 1 ? 'VENDOR_STATE_CONFLICT' : 'VENDOR_STATE_INVALID');
  }
  try {
    return [{ json: {
      authorized: true,
      pairing: false,
      statusCode: 200,
      code: 'LIVE_PRODUCTS_LISTED',
      response: {
        serverTime: new Date().toISOString(),
        products: latestLiveProducts(liveRates)
          .map(({ quotedAtIst: ignoredQuotedAtIst, ...product }) => product),
      },
    } }];
  } catch (error) {
    const code = text(error?.message, 80);
    const unavailable = ['LIVE_RATES_EMPTY', 'LIVE_RATES_STALE', 'LIVE_PRODUCTS_EMPTY'].includes(code);
    return fail(unavailable ? 503 : 500,
      unavailable ? 'Live products are temporarily unavailable.' : 'Live product data is invalid.',
      code || 'LIVE_RATE_STATE_INVALID');
  }
}

const vendorId = text(body.vendor_id ?? body.vendorId, 80);
const deviceId = text(body.device_id ?? body.deviceId, 100);
const jwk = body.public_key_jwk ?? body.publicKeyJwk;
if (body.kind !== 'PAIR_DEVICE' || !vendorId || !deviceId) {
  return fail(400, 'Vendor and device are required.', 'PAIRING_FORMAT_INVALID');
}
if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(vendorId) ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{5,99}$/.test(deviceId)) {
  return fail(400, 'Vendor or device identity is invalid.', 'PAIRING_FORMAT_INVALID');
}
if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' ||
    !/^[A-Za-z0-9_-]{40,50}$/.test(text(jwk.x, 100)) ||
    !/^[A-Za-z0-9_-]{40,50}$/.test(text(jwk.y, 100))) {
  return fail(400, 'This device key is not supported.', 'DEVICE_KEY_INVALID');
}
try {
  const publicX = base64urlToBytes(text(jwk.x, 100));
  const publicY = base64urlToBytes(text(jwk.y, 100));
  if (publicX.length !== 32 || publicY.length !== 32 ||
      !validP256PublicPoint(bytesToBigInt(publicX), bytesToBigInt(publicY))) {
    return fail(400, 'This device key is not a valid P-256 point.', 'DEVICE_KEY_INVALID');
  }
} catch {
  return fail(400, 'This device key is not a valid P-256 point.', 'DEVICE_KEY_INVALID');
}

const vendorMatches = vendors.filter((row) =>
  active(row.Active) && normalizedIdentity(vendorIdFromRow(row), 80) === normalizedIdentity(vendorId, 80));
if (vendorMatches.length !== 1) {
  return fail(vendorMatches.length ? 500 : 404,
    vendorMatches.length ? 'Vendor data is not unique.' : 'Vendor is not active.',
    vendorMatches.length ? 'VENDOR_STATE_CONFLICT' : 'VENDOR_NOT_FOUND');
}
const vendor = vendorMatches[0];
const storedVendorId = vendorIdFromRow(vendor);
const vendorName = text(vendor.Vendor_Name, 100);
if (!storedVendorId || !vendorName) {
  return fail(500, 'Vendor data is incomplete.', 'VENDOR_STATE_INVALID');
}

const requestedKey = {
  kty: 'EC',
  crv: 'P-256',
  x: text(jwk.x, 100),
  y: text(jwk.y, 100),
  ext: true,
  key_ops: ['verify'],
};
const requestedKeyJson = JSON.stringify(requestedKey);
const expectedDeviceId = 'dev_' + sha256Base64url(canonicalJson(requestedKey)).slice(0, 24);
if (deviceId !== expectedDeviceId) {
  return fail(409, 'Device identity does not match its public key.', 'DEVICE_KEY_MISMATCH');
}
const now = new Date();
let preservedKey = requestedKeyJson;
let preservedSequence = 0;
let preservedPairedAt = now.toISOString();
let preservedActive = true;
let bindingId = 'bnd_' + sha256Base64url(
  normalizedIdentity(storedVendorId, 80) + '|' + deviceId + '|' + requestedKey.x + '|' + requestedKey.y,
).slice(0, 36);

const seenBindingIds = new Set();
for (const row of bindings) {
  const storedBindingId = text(row.Binding_ID, 80);
  if (!storedBindingId) continue;
  if (!/^bnd_[A-Za-z0-9_-]{20,60}$/.test(storedBindingId) || seenBindingIds.has(storedBindingId)) {
    return fail(500, 'Device binding identifiers are invalid or duplicated.', 'DEVICE_STATE_CONFLICT');
  }
  seenBindingIds.add(storedBindingId);
}

function storedKeyMatches(row) {
  try {
    const raw = typeof row.Public_Key_JWK === 'string'
      ? JSON.parse(row.Public_Key_JWK)
      : row.Public_Key_JWK;
    return raw?.kty === 'EC' && raw?.crv === 'P-256' &&
      text(raw.x, 100) === requestedKey.x && text(raw.y, 100) === requestedKey.y;
  } catch {
    return false;
  }
}

const sameDeviceBindings = bindings.filter((row) => text(row.Device_ID, 100) === deviceId);
if (sameDeviceBindings.some((row) =>
  normalizedIdentity(row.Vendor_ID, 80) !== normalizedIdentity(storedVendorId, 80))) {
  return fail(409, 'This device identity is already locked to another vendor.', 'DEVICE_VENDOR_LOCKED');
}
const sameVendorDeviceBindings = sameDeviceBindings.filter((row) =>
  normalizedIdentity(row.Vendor_ID, 80) === normalizedIdentity(storedVendorId, 80));
if (sameVendorDeviceBindings.some((row) => !active(row.Active))) {
  return fail(403, 'This vendor device identity has been revoked.', 'DEVICE_REVOKED');
}

const exactBindings = sameVendorDeviceBindings.filter(storedKeyMatches);
const versionedExactBindings = exactBindings.filter((row) => text(row.Binding_ID, 80));
const legacyExactBindings = exactBindings.filter((row) => !text(row.Binding_ID, 80));
if (versionedExactBindings.length > 1 ||
    (versionedExactBindings.length === 0 && legacyExactBindings.length > 1)) {
  return fail(500, 'This exact device enrollment is duplicated.', 'DEVICE_STATE_CONFLICT');
}
const existingExact = versionedExactBindings[0] ?? legacyExactBindings[0] ?? null;

if (existingExact) {
  const existing = existingExact;
  if (!active(existing.Active)) {
    return fail(403, 'This exact device key has been revoked.', 'DEVICE_REVOKED');
  }
  const existingTokenHash = text(existing.Token_Hash, 160);
  if (existingTokenHash && !/^[A-Za-z0-9_-]{43}$/.test(existingTokenHash)) {
    return fail(409, 'Stored device token is invalid.', 'DEVICE_STATE_INVALID');
  }
  const rawSavedSequence = text(existing.Last_Sequence, 40);
  const savedSequence = rawSavedSequence ? Number(rawSavedSequence) : 0;
  if (!Number.isSafeInteger(savedSequence) || savedSequence < 0) {
    return fail(409, 'Stored device sequence is invalid.', 'DEVICE_STATE_INVALID');
  }
  const existingBindingId = text(existing.Binding_ID, 80);
  if (existingBindingId) bindingId = existingBindingId;
  preservedSequence = savedSequence;
  preservedPairedAt = text(existing.Paired_At, 80) || preservedPairedAt;
  preservedActive = existing.Active;
}

const bindingIdOwners = bindings.filter((row) => text(row.Binding_ID, 80) === bindingId);
if (bindingIdOwners.length > 1 ||
    (bindingIdOwners.length === 1 && bindingIdOwners[0] !== existingExact)) {
  return fail(500, 'Generated device binding identity conflicts with stored data.', 'DEVICE_STATE_CONFLICT');
}

const token = text($('Generate Pairing Token').first().json.pairingToken, 100);
if (!/^[A-Za-z0-9_-]{40,100}$/.test(token)) {
  return fail(500, 'Secure pairing service is unavailable.', 'SERVICE_UNAVAILABLE');
}
const tokenHash = sha256Base64url(token);
const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
const responseVendor = {
  vendor_id: storedVendorId,
  vendor_name: vendorName,
  id: storedVendorId,
  name: vendorName,
};

return [{ json: {
  authorized: true,
  pairing: true,
  statusCode: 200,
  code: 'PAIRED',
  response: {
    token,
    expires_at: expiresAt,
    last_sequence: preservedSequence,
    expiresAt,
    lastSequence: preservedSequence,
    vendor: responseVendor,
  },
  Token_Hash: tokenHash,
  Binding_ID: bindingId,
  Vendor_ID: storedVendorId,
  Device_ID: sheetText(deviceId, 100),
  Public_Key_JWK: preservedKey,
  Expires_At: expiresAt,
  Active: preservedActive,
  Last_Sequence: preservedSequence,
  Paired_At: preservedPairedAt,
  Last_Seen_At: now.toISOString(),
} }];
`.trim();

const eventCode = String.raw`
const request = $('Order Event Webhook').first().json;
const body = request.body ?? request;
const headers = request.headers ?? {};
const bindings = $('Read Device Bindings').all().map((item) => item.json ?? {});
const vendors = $('Read Vendors For Event').all().map((item) => item.json ?? {});
const ledger = $('Read Vendor Attempts').all().map((item) => item.json ?? {});
const liveRates = $('Read Live Rates For Event').all().map((item) => item.json ?? {});
${n8nRuntimeCrypto}

function text(value, max = 180) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

function sheetText(value, max = 180) {
  const clean = text(value, max);
  return /^[=+\-@]/.test(clean) ? "'" + clean : clean;
}

function versionText(value) {
  if (typeof value !== 'string') return '';
  return text(value, 60).replace(/[^A-Za-z0-9._+-]/g, '');
}

function active(value) {
  return value === true || ['true', 'yes', '1', 'active'].includes(text(value, 16).toLowerCase());
}

function fail(statusCode, message, code = 'EVENT_REJECTED', lastSequence = null, eventId = '') {
  return [{ json: {
    accepted: false,
    duplicate: false,
    statusCode,
    message,
    code,
    lastSequence,
    Event_ID: sheetText(eventId, 100),
  } }];
}

function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function ist(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).format(date).replace(',', '');
}

function normalizedIdentity(value, max = 100) {
  return text(value, max).replace(/\s+/g, '').toUpperCase();
}

function normalizedBusinessText(value, max = 100) {
  return text(value, max).replace(/\s+/g, ' ').toUpperCase();
}

function vendorIdFromRow(row) {
  const name = text(row?.Vendor_Name, 100).replace(/\s+/g, ' ');
  const slug = name.normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60)
    .replace(/_+$/g, '');
  return slug ? 'vendor_' + slug + '_001' : '';
}

${liveRateHelpers}

function sameSheetInstant(left, right) {
  const leftTimestamp = parseLiveRateTimestamp(left);
  const rightTimestamp = parseLiveRateTimestamp(right);
  return Boolean(leftTimestamp && rightTimestamp && leftTimestamp.millis === rightTimestamp.millis);
}

function parseRfc3339UtcMillis(value) {
  const raw = text(value, 80);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(raw)) return null;
  const parsed = parseLiveRateTimestamp(raw);
  return parsed ? parsed.millis : null;
}

function sameOptionalNumber(left, right) {
  const leftText = text(left, 40);
  const rightText = text(right, 40);
  if (!leftText || !rightText) return !leftText && !rightText;
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  return Number.isFinite(leftNumber) && Number.isFinite(rightNumber) && leftNumber === rightNumber;
}

function wholeGramQuantity(value) {
  const raw = text(value, 40);
  if (!/^[1-9]\d{0,6}$/.test(raw)) return null;
  const quantity = Number(raw);
  return Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 1000000 ? quantity : null;
}

function legacyQuoteQuantityGrams(lotsValue, productName) {
  const rawLots = text(lotsValue, 40);
  if (!/^[1-9]\d{0,3}$/.test(rawLots)) return null;
  const lots = Number(rawLots);
  if (!Number.isSafeInteger(lots) || lots < 1 || lots > 1000) return null;
  const productSizeGrams = explicitProductSizeGrams(productName);
  if (!productSizeGrams) return null;
  const grams = lots * productSizeGrams;
  return Number.isSafeInteger(grams) && grams >= 1 && grams <= 1000000 ? grams : null;
}

function sameStoredRecord(row, expected) {
  return text(row.Attempt_ID, 100) === expected.Attempt_ID &&
    text(row.Device_ID, 100) === expected.Device_ID &&
    Number(row.Sequence) === expected.Sequence &&
    normalizedIdentity(row.Vendor_ID, 80) === expected.Vendor_ID &&
    sameSheetInstant(row.Event_Time_IST, expected.Event_Time_IST) &&
    text(row.Event_Type, 20).toUpperCase() === expected.Event_Type &&
    text(row.Source, 60) === expected.Source &&
    normalizedIdentity(row.Order_ID, 100) === expected.Order_ID &&
    normalizedBusinessText(row.Product, 100) === expected.Product &&
    text(row.Side, 8).toUpperCase() === 'BUY' &&
    sameOptionalNumber(row.Quantity, expected.Quantity) &&
    sameOptionalNumber(row.Rate, expected.Rate) &&
    sameOptionalNumber(row.Total, expected.Total) &&
    (!text(row.Quantity_Unit, 12) || text(row.Quantity_Unit, 12).toUpperCase() === expected.Quantity_Unit) &&
    (!text(row.Binding_ID, 80) || text(row.Binding_ID, 80) === expected.Binding_ID) &&
    text(row.Quoted_At_IST, 40) === expected.Quoted_At_IST &&
    normalizedScripCode(row.Scrip_Code) === expected.Scrip_Code &&
    text(row.Mode, 20).toUpperCase() === expected.Mode &&
    text(row.Outcome, 40).toUpperCase() === expected.Outcome &&
    text(row.Error_Message, 300) === expected.Error_Message &&
    text(row.Page_Path, 120) === expected.Page_Path;
}

if (JSON.stringify(body).length > 20000) {
  return fail(413, 'Event is too large.', 'PAYLOAD_TOO_LARGE');
}

const authHeader = Object.entries(headers).find(([key]) => key.toLowerCase() === 'authorization')?.[1] ?? '';
const match = /^Bearer\s+(.+)$/i.exec(String(authHeader));
if (!match) return fail(401, 'Device token is required.', 'TOKEN_REQUIRED');
const rawToken = match[1].trim();
if (rawToken.length < 32 || rawToken.length > 256) {
  return fail(401, 'Device token is invalid.', 'TOKEN_INVALID');
}

const tokenHash = sha256Base64url(rawToken);
const bindingMatches = bindings.filter((row) => text(row.Token_Hash, 160) === tokenHash);
if (bindingMatches.length !== 1) {
  return fail(bindingMatches.length ? 500 : 401,
    bindingMatches.length ? 'Device binding is not unique.' : 'Device session is invalid or expired.',
    bindingMatches.length ? 'DEVICE_STATE_CONFLICT' : 'SESSION_INVALID');
}
const device = bindingMatches[0];
const expiresAtMs = Date.parse(device.Expires_At);
if (!active(device.Active) || !Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
  return fail(401, 'Device session is invalid or expired.', 'SESSION_INVALID');
}
const bindingId = text(device.Binding_ID, 80);
if (!/^bnd_[A-Za-z0-9_-]{20,60}$/.test(bindingId)) {
  return fail(401, 'Device session must be paired again.', 'SESSION_REPAIR_REQUIRED');
}
if (bindings.filter((row) => text(row.Binding_ID, 80) === bindingId).length !== 1) {
  return fail(500, 'Device binding identity is not unique.', 'DEVICE_STATE_CONFLICT');
}
const vendorId = text(device.Vendor_ID, 80);
if (!vendorId) {
  return fail(500, 'Device vendor binding is incomplete.', 'DEVICE_STATE_INVALID');
}
const vendorMatches = vendors.filter((row) =>
  active(row.Active) && normalizedIdentity(vendorIdFromRow(row), 80) === normalizedIdentity(vendorId, 80));
if (vendorMatches.length !== 1 || !text(vendorMatches[0].Vendor_Name, 100)) {
  return fail(500, 'Bound vendor data is missing or ambiguous.',
    vendorMatches.length > 1 ? 'VENDOR_STATE_CONFLICT' : 'VENDOR_STATE_INVALID');
}
const vendorName = text(vendorMatches[0].Vendor_Name, 100);

const storedSequence = Number(device.Last_Sequence ?? 0);
if (!Number.isSafeInteger(storedSequence) || storedSequence < 0) {
  return fail(500, 'Stored device sequence is invalid.', 'DEVICE_STATE_INVALID');
}
let lastSequence = storedSequence;
for (const row of ledger) {
  const rowBindingId = text(row.Binding_ID, 80);
  const isExactBindingRow = rowBindingId ? rowBindingId === bindingId :
    (storedSequence > 0 && text(row.Device_ID, 100) === text(device.Device_ID, 100) &&
      normalizedIdentity(row.Vendor_ID, 80) === normalizedIdentity(vendorId, 80));
  if (!isExactBindingRow) continue;
  const ledgerSequence = Number(row.Sequence);
  if (!Number.isSafeInteger(ledgerSequence) || ledgerSequence <= 0) {
    return fail(500, 'Recorded device sequence is invalid.', 'LEDGER_STATE_INVALID', lastSequence);
  }
  lastSequence = Math.max(lastSequence, ledgerSequence);
}

const signature = text(body.signature, 300);
const { signature: ignoredSignature, ...envelope } = body;
const source = text(envelope.source, 60);
const trade = envelope.trade ?? {};
const attempt = envelope.attempt ?? {};
const sequence = envelope.sequence;
const eventId = text(envelope.eventId, 100);

if (envelope.schemaVersion !== 1 || !/^evt_[A-Za-z0-9_-]{8,80}$/.test(eventId)) {
  return fail(400, 'Event format is invalid.', 'EVENT_FORMAT_INVALID', lastSequence);
}
const envelopeVendorCode = text(envelope.vendorCode, 80);
if (text(envelope.deviceId, 100) !== text(device.Device_ID, 100) ||
    normalizedIdentity(envelope.vendorId, 80) !== normalizedIdentity(vendorId, 80) ||
    (envelopeVendorCode && normalizedIdentity(envelopeVendorCode, 80) !== normalizedIdentity(vendorId, 80))) {
  return fail(403, 'Event identity does not match this device.', 'IDENTITY_MISMATCH', lastSequence, eventId);
}

let signatureValid = false;
try {
  const jwk = typeof device.Public_Key_JWK === 'string'
    ? JSON.parse(device.Public_Key_JWK)
    : device.Public_Key_JWK;
  signatureValid = verifyP256Sha256Raw(jwk, signature, canonicalJson(envelope));
} catch {
  signatureValid = false;
}
if (!signatureValid) {
  return fail(401, 'Event signature could not be verified.', 'SIGNATURE_INVALID', lastSequence, eventId);
}

const liveSources = [
  'ARIHANT_PENDING_DOM',
  'ARIHANT_TRADES_DOM',
  'ARIHANT_ANDROID_PENDING_DOM',
  'ARIHANT_ANDROID_TRADES_DOM',
  'SUNAAR_PHONE_MANUAL',
];
const isAndroidAttempt = source === 'ARIHANT_ANDROID_BUY_ATTEMPT';
const isChromeAttempt = source === 'ARIHANT_CHROME_BUY_ATTEMPT';
const isAttempt = isAndroidAttempt || isChromeAttempt;
const isAndroidQuote = source === 'SUNAAR_ANDROID_QUOTE';
const isConfirmed = liveSources.includes(source);
const isPhoneManual = source === 'SUNAAR_PHONE_MANUAL';
const isAndroidPending = source === 'ARIHANT_ANDROID_PENDING_DOM';
const isAndroidTrades = source === 'ARIHANT_ANDROID_TRADES_DOM';
const isAndroidEvent = isAndroidPending || isAndroidTrades || isAndroidAttempt || isAndroidQuote;
if (!isAttempt && !isConfirmed && !isAndroidQuote) {
  return fail(422, 'Event source is not supported.', 'SOURCE_UNSUPPORTED', lastSequence, eventId);
}
if (isAndroidEvent && (!versionText(envelope.parserVersion) || !versionText(envelope.extensionVersion))) {
  return fail(422, 'Android capture version metadata is invalid.', 'ANDROID_VERSION_INVALID', lastSequence, eventId);
}
if (isChromeAttempt && !versionText(envelope.extensionVersion)) {
  return fail(422, 'Chrome capture version metadata is invalid.', 'CHROME_VERSION_INVALID', lastSequence, eventId);
}

let record;
if (isAndroidQuote) {
  const attemptId = text(attempt.attemptId, 100);
  const productKey = text(attempt.productKey, 140);
  const scripCode = normalizedScripCode(attempt.scripCode);
  const attemptedAtMillis = parseRfc3339UtcMillis(envelope.attemptedAt);
  const capturedAtMillis = parseRfc3339UtcMillis(envelope.capturedAt);
  const eventTime = attemptedAtMillis === null ? '' : ist(attemptedAtMillis);
  const rawQuantity = text(attempt.quantity, 40);
  const rawQuantityGrams = text(attempt.quantityGrams, 40);
  const quantityUnit = text(attempt.quantityUnit, 12).toUpperCase();
  const isExplicitGramQuote = Boolean(rawQuantityGrams || quantityUnit);
  const quantity = Number(rawQuantity);
  const explicitQuantityGrams = wholeGramQuantity(rawQuantityGrams);
  if (!/^att_[A-Za-z0-9_-]{8,80}$/.test(attemptId)) {
    return fail(422, 'Quote identity is invalid.', 'ATTEMPT_ID_INVALID', lastSequence, eventId);
  }
  if (text(attempt.status, 30).toUpperCase() !== 'QUOTE_SUBMITTED' ||
      text(attempt.mode, 20).toUpperCase() !== 'INTENT' ||
      text(attempt.side, 8).toUpperCase() !== 'BUY') {
    return fail(422, 'Quote intent format is invalid.', 'QUOTE_FORMAT_INVALID', lastSequence, eventId);
  }
  const expectedProductPrefix = 'ARIHANT:' + scripCode + ':';
  if (!scripCode || !productKey.startsWith(expectedProductPrefix) ||
      !/^[A-Za-z0-9_-]{12}$/.test(productKey.slice(expectedProductPrefix.length)) ||
      productKey.length !== expectedProductPrefix.length + 12) {
    return fail(422, 'Selected live product is invalid.', 'PRODUCT_KEY_INVALID', lastSequence, eventId);
  }
  if (isExplicitGramQuote) {
    if (quantityUnit !== 'GM' || explicitQuantityGrams === null ||
        wholeGramQuantity(rawQuantity) !== explicitQuantityGrams) {
      return fail(422, 'Quantity and quantityGrams must be matching whole grams from 1 to 1000000.',
        'QUOTE_QUANTITY_INVALID', lastSequence, eventId);
    }
  } else if (!/^[1-9]\d{0,3}$/.test(rawQuantity) ||
      !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000) {
    return fail(422, 'Legacy quote quantity must be whole lots from 1 to 1000.',
      'QUOTE_QUANTITY_INVALID', lastSequence, eventId);
  }
  if (!eventTime || capturedAtMillis === null) {
    return fail(422, 'Quote submit and capture times must be RFC3339 UTC.',
      'ATTEMPT_TIME_INVALID', lastSequence, eventId);
  }

  const priorQuoteEvents = ledger.filter((row) => text(row.Event_ID, 100) === eventId);
  if (priorQuoteEvents.length) {
    if (priorQuoteEvents.length !== 1) {
      return fail(422, 'This event ID is already ambiguous.', 'EVENT_ID_CONFLICT', lastSequence, eventId);
    }
    const stored = priorQuoteEvents[0];
    const storedProduct = text(stored.Product, 160).replace(/\s+/g, ' ');
    const storedQuantity = Number(stored.Quantity);
    const storedRate = Number(stored.Rate);
    const storedQuotedAt = parseLiveRateTimestamp(stored.Quoted_At_IST);
    const expectedStoredQuantityGrams = isExplicitGramQuote
      ? explicitQuantityGrams
      : legacyQuoteQuantityGrams(rawQuantity, storedProduct);
    const storedQuantityUnit = text(stored.Quantity_Unit, 12).toUpperCase();
    const storedQuantityMatches = expectedStoredQuantityGrams !== null &&
      Number.isSafeInteger(storedQuantity) &&
      (storedQuantity === expectedStoredQuantityGrams ||
        (!isExplicitGramQuote && !storedQuantityUnit && storedQuantity === quantity));
    const exactRetry =
      normalizedIdentity(stored.Vendor_ID, 80) === normalizedIdentity(vendorId, 80) &&
      text(stored.Device_ID, 100) === text(device.Device_ID, 100) &&
      (!text(stored.Binding_ID, 80) || text(stored.Binding_ID, 80) === bindingId) &&
      Number(stored.Sequence) === sequence &&
      text(stored.Source, 60) === 'SUNAAR_ANDROID_QUOTE' &&
      text(stored.Attempt_ID, 100) === attemptId &&
      sameSheetInstant(stored.Event_Time_IST, eventTime) &&
      storedQuantityMatches &&
      (!storedQuantityUnit || storedQuantityUnit === 'GM') &&
      normalizedScripCode(stored.Scrip_Code) === scripCode &&
      Boolean(storedProduct) && productKeyForScrip(scripCode, storedProduct) === productKey &&
      text(stored.Side, 8).toUpperCase() === 'BUY' &&
      text(stored.Event_Type, 30).toUpperCase() === 'QUOTE_SUBMITTED' &&
      text(stored.Mode, 20).toUpperCase() === 'INTENT' &&
      text(stored.Outcome, 30).toUpperCase() === 'QUOTE_SUBMITTED' &&
      text(stored.Page_Path, 120) === '/sunaar/purchase-intent' &&
      text(stored.Signature_Status, 30).toUpperCase() === 'VERIFIED' &&
      Number.isFinite(storedRate) && storedRate > 0 && storedRate <= 1000000000000 &&
      Boolean(storedQuotedAt);
    if (!exactRetry) {
      return fail(422, 'This event ID is already used by different data.',
        'EVENT_ID_CONFLICT', lastSequence, eventId);
    }
    return [{ json: {
      accepted: true,
      duplicate: true,
      idempotentRetry: true,
      statusCode: 200,
      code: 'QUOTE_RECORDED',
      message: 'Quote was already recorded.',
      lastSequence,
      Event_ID: sheetText(eventId, 100),
      Attempt_ID: sheetText(attemptId, 100),
      Product_Key: productKey,
      Product: sheetText(storedProduct, 160),
      Quantity: expectedStoredQuantityGrams,
      Response_Quantity: quantity,
      Quantity_Grams: expectedStoredQuantityGrams,
      Quantity_Unit: 'GM',
      Rate: storedRate,
      Quoted_At_IST: storedQuotedAt.quotedAtIst,
      Quoted_At_UTC: storedQuotedAt.quotedAt,
      Server_Time_UTC: new Date().toISOString(),
      Scrip_Code: scripCode,
      Source: 'SUNAAR_ANDROID_QUOTE',
      Sync_Status: 'QUOTE_RECORDED',
    } }];
  }

  const quoteNowMillis = Date.now();
  const quoteTimes = [attemptedAtMillis, capturedAtMillis];
  if (quoteTimes.some((timestamp) =>
    quoteNowMillis - timestamp > 5 * 60 * 1000 || timestamp - quoteNowMillis > 60 * 1000)) {
    return fail(409, 'Quote event is outside the allowed five-minute window.',
      'QUOTE_EVENT_STALE', lastSequence, eventId);
  }

  let products;
  try {
    products = latestLiveProducts(liveRates);
  } catch (error) {
    const liveCode = text(error?.message, 80);
    const unavailable = ['LIVE_RATES_EMPTY', 'LIVE_RATES_STALE', 'LIVE_PRODUCTS_EMPTY'].includes(liveCode);
    return fail(unavailable ? 503 : 500,
      unavailable ? 'Live quote is temporarily unavailable.' : 'Live quote data is invalid.',
      liveCode || 'LIVE_RATE_STATE_INVALID', lastSequence, eventId);
  }
  const quoteMatches = products.filter((product) =>
    product.productKey === productKey && product.scripCode === scripCode);
  if (quoteMatches.length !== 1) {
    const rolled = products.some((product) => product.scripCode === scripCode);
    return fail(rolled ? 409 : 422,
      rolled ? 'Selected product contract has rolled. Refresh live products.'
        : 'Selected product is not available in the newest live batch.',
      rolled ? 'PRODUCT_ROLLED' : 'PRODUCT_NOT_AVAILABLE', lastSequence, eventId);
  }
  const quote = quoteMatches[0];
  const quantityGrams = isExplicitGramQuote
    ? explicitQuantityGrams
    : legacyQuoteQuantityGrams(rawQuantity, quote.productName);
  if (quantityGrams === null) {
    return fail(422, 'Legacy quote quantity cannot be converted safely to grams.',
      'QUOTE_PRODUCT_SIZE_INVALID', lastSequence, eventId);
  }
  record = {
    Attempt_ID: sheetText(attemptId, 100),
    Event_Time_IST: eventTime,
    Event_Type: 'QUOTE_SUBMITTED',
    Order_ID: '',
    Product: sheetText(quote.productName, 160),
    Side: 'BUY',
    Quantity: quantityGrams,
    Response_Quantity: quantity,
    Quantity_Grams: quantityGrams,
    Quantity_Unit: 'GM',
    Rate: Number(quote.latestPrice),
    Total: '',
    Quoted_At_IST: quote.quotedAtIst,
    Quoted_At_UTC: quote.quotedAt,
    Product_Key: quote.productKey,
    Scrip_Code: quote.scripCode,
    Mode: 'INTENT',
    Outcome: 'QUOTE_SUBMITTED',
    Error_Message: '',
    Page_Path: '/sunaar/purchase-intent',
  };
} else if (isAttempt) {
  const attemptId = text(attempt.attemptId, 100);
  const outcome = text(attempt.status, 20).toUpperCase();
  const mode = text(attempt.mode, 20).toUpperCase();
  const product = text(attempt.symbol, 100) || text(attempt.scripCode, 100);
  const eventTime = ist(envelope.attemptedAt);
  const rawQuantity = text(attempt.quantity, 40);
  const rawQuantityGrams = text(attempt.quantityGrams, 40);
  const quantityUnit = text(attempt.quantityUnit, 12).toUpperCase();
  const hasExplicitGramQuantity = Boolean(rawQuantityGrams || quantityUnit);
  const rawRate = text(attempt.quotedPrice, 40);
  const rawTotal = text(attempt.total, 40);
  const quantity = rawQuantity ? Number(rawQuantity) : '';
  const rate = rawRate ? Number(rawRate) : '';
  const total = rawTotal ? Number(rawTotal) : '';
  const clientError = text(attempt.errorMessage, 300);
  if (!/^att_[A-Za-z0-9_-]{8,80}$/.test(attemptId)) {
    return fail(422, 'Attempt identity is invalid.', 'ATTEMPT_ID_INVALID', lastSequence, eventId);
  }
  if (text(attempt.side, 8).toUpperCase() !== 'BUY') {
    return fail(422, 'Only BUY attempts are accepted.', 'SIDE_NOT_BUY', lastSequence, eventId);
  }
  if (!['MARKET', 'PENDING'].includes(mode)) {
    return fail(422, 'Attempt mode is invalid.', 'ATTEMPT_MODE_INVALID', lastSequence, eventId);
  }
  if (!['ATTEMPTED', 'ERROR', 'CONFIRMED'].includes(outcome)) {
    return fail(422, 'Attempt outcome is invalid.', 'ATTEMPT_OUTCOME_INVALID', lastSequence, eventId);
  }
  if (!eventTime) {
    return fail(422, 'Attempt time is invalid.', 'ATTEMPT_TIME_INVALID', lastSequence, eventId);
  }
  if (hasExplicitGramQuantity &&
      (quantityUnit !== 'GM' || wholeGramQuantity(rawQuantity) === null ||
        wholeGramQuantity(rawQuantity) !== wholeGramQuantity(rawQuantityGrams))) {
    return fail(422, 'Attempt gram quantity fields do not match.',
      'ATTEMPT_VALUE_INVALID', lastSequence, eventId);
  }
  if ((rawQuantity && (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1000000)) ||
      (rawRate && (!Number.isFinite(rate) || rate <= 0 || rate > 1000000000000)) ||
      (rawTotal && (!Number.isFinite(total) || total <= 0 || total > 1000000000000000000))) {
    return fail(422, 'Attempt quantity, rate or total is invalid.', 'ATTEMPT_VALUE_INVALID', lastSequence, eventId);
  }
  if (outcome === 'ERROR' && !clientError) {
    return fail(422, 'An error attempt requires an error message.', 'ATTEMPT_ERROR_REQUIRED', lastSequence, eventId);
  }
  const ledgerSource = text(attempt.ledgerSource, 60);
  const orderId = text(attempt.orderId, 100);
  const confirmedPagePath = ledgerSource === 'ARIHANT_PENDING_DOM' ? '/www/Orders.htm'
    : (ledgerSource === 'ARIHANT_TRADES_DOM' ? '/www/Trades.htm' : '');
  if (outcome === 'CONFIRMED' && (!confirmedPagePath || (ledgerSource === 'ARIHANT_PENDING_DOM' && !orderId))) {
    return fail(422, 'Confirmed attempt provenance is invalid.', 'ATTEMPT_CONFIRMATION_INVALID', lastSequence, eventId);
  }
  record = {
    Attempt_ID: sheetText(attemptId, 100),
    Event_Time_IST: eventTime,
    Event_Type: outcome === 'ERROR' ? 'ERROR' : (outcome === 'CONFIRMED' ? 'CONFIRMED' : 'ATTEMPT'),
    Order_ID: outcome === 'CONFIRMED' ? sheetText(orderId, 100) : '',
    Product: sheetText(product, 100),
    Side: 'BUY',
    Quantity: quantity,
    Quantity_Unit: rawQuantity ? 'GM' : '',
    Rate: rate,
    Total: total,
    Quoted_At_IST: '',
    Quoted_At_UTC: '',
    Product_Key: '',
    Scrip_Code: '',
    Mode: mode,
    Outcome: outcome,
    Error_Message: outcome === 'ERROR' ? sheetText(clientError, 300) : '',
    Page_Path: outcome === 'CONFIRMED' ? confirmedPagePath : '/www/BuySell.htm',
  };
} else {
  if (text(trade.side, 8).toUpperCase() !== 'BUY') {
    return fail(422, 'Only BUY events are accepted.', 'SIDE_NOT_BUY', lastSequence, eventId);
  }
  if (isAndroidPending && !text(trade.orderId, 100)) {
    return fail(422, 'Android pending orders require an order ID.', 'ANDROID_ORDER_REQUIRED', lastSequence, eventId);
  }
  if (isPhoneManual && (!text(trade.orderId, 100) || !text(trade.symbol, 100))) {
    return fail(422, 'Phone orders require an order ID and product.', 'MOBILE_ORDER_REQUIRED', lastSequence, eventId);
  }
  const rawQuantity = text(trade.quantity, 40);
  const rawQuantityGrams = text(trade.quantityGrams, 40);
  const quantityUnit = text(trade.quantityUnit, 12).toUpperCase();
  const hasExplicitGramQuantity = Boolean(rawQuantityGrams || quantityUnit);
  const quantity = Number(rawQuantity);
  const rate = Number(trade.price);
  const total = quantity * rate;
  const eventTime = ist(envelope.capturedAt || envelope.attemptedAt);
  if (hasExplicitGramQuantity &&
      (quantityUnit !== 'GM' || wholeGramQuantity(rawQuantity) === null ||
        wholeGramQuantity(rawQuantity) !== wholeGramQuantity(rawQuantityGrams))) {
    return fail(422, 'Confirmed gram quantity fields do not match.',
      'ORDER_VALUE_INVALID', lastSequence, eventId);
  }
  if (!eventTime || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1000000 ||
      !Number.isFinite(rate) || rate <= 0 || rate > 1000000000000 || !Number.isFinite(total)) {
    return fail(422, 'Confirmed order values or time are invalid.', 'ORDER_VALUE_INVALID', lastSequence, eventId);
  }
  const outcome = isPhoneManual ? 'VENDOR_REPORTED'
    : (isAndroidPending ? 'PENDING'
      : (isAndroidTrades ? 'TRADE' : text(trade.status, 40).toUpperCase()));
  const mode = isPhoneManual ? 'MANUAL'
    : (isAndroidPending ? 'PENDING'
      : (isAndroidTrades ? 'MARKET' : (text(trade.mode, 20).toUpperCase() === 'PENDING' ? 'PENDING' : 'MARKET')));
  const pagePath = isPhoneManual ? '/mobile/order-entry'
    : (isAndroidPending ? '/www/Orders.htm'
      : (isAndroidTrades ? '/www/Trades.htm' : sheetText(envelope.pagePath, 120)));
  record = {
    Attempt_ID: '',
    Event_Time_IST: eventTime,
    Event_Type: 'CONFIRMED',
    Order_ID: sheetText(trade.orderId, 100),
    Product: sheetText(trade.symbol, 100),
    Side: 'BUY',
    Quantity: quantity,
    Quantity_Unit: 'GM',
    Rate: rate,
    Total: Number(total.toFixed(4)),
    Quoted_At_IST: '',
    Quoted_At_UTC: '',
    Product_Key: '',
    Scrip_Code: '',
    Mode: mode,
    Outcome: sheetText(outcome || 'CONFIRMED', 40),
    Error_Message: '',
    Page_Path: pagePath,
  };
}

const expected = {
  Attempt_ID: text(record.Attempt_ID, 100),
  Device_ID: text(device.Device_ID, 100),
  Sequence: sequence,
  Vendor_ID: normalizedIdentity(vendorId, 80),
  Event_Time_IST: record.Event_Time_IST,
  Event_Type: record.Event_Type,
  Source: source,
  Order_ID: normalizedIdentity(record.Order_ID, 100),
  Product: normalizedBusinessText(record.Product, 100),
  Quantity: record.Quantity,
  Quantity_Unit: text(record.Quantity_Unit, 12).toUpperCase(),
  Binding_ID: bindingId,
  Rate: record.Rate,
  Total: record.Total,
  Quoted_At_IST: text(record.Quoted_At_IST, 40),
  Scrip_Code: normalizedScripCode(record.Scrip_Code),
  Mode: text(record.Mode, 20).toUpperCase(),
  Outcome: text(record.Outcome, 40).toUpperCase(),
  Error_Message: text(record.Error_Message, 300),
  Page_Path: text(record.Page_Path, 120),
};
const eventMatches = ledger.filter((row) => text(row.Event_ID, 100) === eventId);
if (eventMatches.length) {
  if (eventMatches.length !== 1 || !sameStoredRecord(eventMatches[0], expected)) {
    return fail(422, 'This event ID is already used by different data.', 'EVENT_ID_CONFLICT', lastSequence, eventId);
  }
  return [{ json: {
    accepted: true,
    duplicate: true,
    statusCode: 409,
    code: 'EVENT_DUPLICATE',
    message: 'Event is already recorded.',
    Event_ID: sheetText(eventId, 100),
    Sync_Status: 'DUPLICATE',
    lastSequence,
  } }];
}

if (typeof sequence !== 'number' || !Number.isSafeInteger(sequence) || sequence <= 0 || sequence <= lastSequence) {
  return fail(409, 'Sequence conflicts with the latest recorded device event.', 'SEQUENCE_CONFLICT', lastSequence, eventId);
}

const receivedAt = new Date();
const syncStatus = isAndroidQuote ? 'QUOTE_RECORDED' : (isAttempt ? 'ATTEMPT_REPORTED' : 'REPORTED');
return [{ json: {
  accepted: true,
  duplicate: false,
  statusCode: 200,
  code: isAndroidQuote ? 'QUOTE_RECORDED'
    : (record.Event_Type === 'ERROR' ? 'ERROR_REPORTED'
      : (record.Event_Type === 'ATTEMPT' ? 'ATTEMPT_REPORTED' : 'CONFIRMED_REPORTED')),
  lastSequence: sequence,
  Event_Time_IST: record.Event_Time_IST,
  Vendor_Name: sheetText(vendorName, 100),
  Product: record.Product,
  Side: record.Side,
  Quantity: record.Quantity,
  Response_Quantity: record.Response_Quantity ?? record.Quantity,
  Quantity_Grams: record.Quantity_Grams ?? (record.Quantity_Unit === 'GM' ? record.Quantity : ''),
  Quantity_Unit: record.Quantity_Unit,
  Rate: record.Rate,
  Total: record.Total,
  Quoted_At_IST: record.Quoted_At_IST,
  Quoted_At_UTC: record.Quoted_At_UTC,
  Server_Time_UTC: receivedAt.toISOString(),
  Product_Key: record.Product_Key,
  Scrip_Code: record.Scrip_Code,
  Outcome: record.Outcome,
  Error_Message: record.Error_Message,
  Received_At_IST: ist(receivedAt),
  Event_Type: record.Event_Type,
  Mode: record.Mode,
  Order_ID: record.Order_ID,
  Event_ID: sheetText(eventId, 100),
  Attempt_ID: record.Attempt_ID,
  Device_ID: sheetText(device.Device_ID, 100),
  Binding_ID: bindingId,
  Sequence: sequence,
  Vendor_ID: sheetText(vendorId, 80),
  Source: source,
  Page_Path: record.Page_Path,
  Signature_Status: 'VERIFIED',
  Sync_Status: syncStatus,
  Token_Hash: text(device.Token_Hash, 160),
  Expires_At: text(device.Expires_At, 80),
  Active: device.Active,
  Last_Sequence: sequence,
  Paired_At: text(device.Paired_At, 80),
  Last_Seen_At: receivedAt.toISOString(),
  Public_Key_JWK: device.Public_Key_JWK,
} }];
`.trim();

const bindingColumns = [
  'Token_Hash', 'Vendor_ID', 'Device_ID', 'Public_Key_JWK',
  'Expires_At', 'Active', 'Last_Sequence', 'Paired_At', 'Last_Seen_At', 'Binding_ID',
];

const attemptColumns = [
  'Event_Time_IST', 'Vendor_Name', 'Product', 'Side', 'Quantity', 'Rate', 'Total',
  'Outcome', 'Error_Message', 'Received_At_IST', 'Event_Type', 'Mode', 'Order_ID',
  'Event_ID', 'Attempt_ID', 'Device_ID', 'Sequence', 'Vendor_ID', 'Source', 'Page_Path',
  'Signature_Status', 'Sync_Status', 'Quoted_At_IST', 'Scrip_Code', 'Quantity_Unit', 'Binding_ID',
];

const nodes = [
  {
    parameters: { httpMethod: 'POST', path: 'sunaar-bullion-auth', responseMode: 'responseNode', options: {} },
    type: 'n8n-nodes-base.webhook', typeVersion: 2.1, position: [-1480, -260],
    id: '7c7189af-a780-43d4-a7a6-dad0a774a211', name: 'Auth Webhook',
    webhookId: '3db1dc4c-9c09-4db9-b48e-5171805e6b3c',
  },
  googleRead({ id: '06a0954a-48a2-42f5-b252-0cceab518e61', name: 'Read Vendors', sheet: 'Vendors', position: [-1260, -260] }),
  googleRead({ id: '25c614d9-c755-45cb-91a8-52e2d20478a4', name: 'Read Device Bindings For Pairing', sheet: '_Device_Bindings', position: [-1040, -260] }),
  googleRead({ id: '2edfa67e-f72c-468f-a29b-f28b34c89438', name: 'Read Live Rates For Products', sheet: 'Live_Rates', position: [-820, -260] }),
  {
    parameters: { action: 'generate', dataPropertyName: 'pairingToken', encodingType: 'base64', stringLength: 43 },
    type: 'n8n-nodes-base.crypto', typeVersion: 2, position: [-600, -260],
    id: '3521866f-b42b-4f25-81ea-2c94b31415f3', name: 'Generate Pairing Token', executeOnce: true,
  },
  {
    parameters: { jsCode: authCode }, type: 'n8n-nodes-base.code', typeVersion: 2, position: [-370, -260],
    id: 'a1b14d1e-f414-4238-b331-9aa4d2e0560f', name: 'Handle Auth Request',
  },
  {
    parameters: { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 }, conditions: [{ id: 'auth-ok', leftValue: '={{ $json.authorized }}', rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' }, options: {} },
    type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [-130, -260],
    id: '62c1c39f-55de-47b4-8a0d-a76394d295b1', name: 'Auth Approved?',
  },
  {
    parameters: { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 }, conditions: [{ id: 'pair-device', leftValue: '={{ $json.pairing }}', rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' }, options: {} },
    type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [130, -350],
    id: '303667ad-1d67-4374-abce-b91d9c8cc501', name: 'Pair Device?',
  },
  googleUpsert({ id: 'b7f22a70-b999-4812-a998-df94769fa0d0', name: 'Upsert Device Binding', sheet: '_Device_Bindings', position: [390, -430], names: bindingColumns, match: 'Binding_ID', sourceNode: 'Handle Auth Request' }),
  {
    parameters: { respondWith: 'json', responseBody: "={{ $('Handle Auth Request').first().json.response }}", options: { responseCode: 200 } },
    type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.4, position: [650, -350],
    id: '788a1834-566b-4abf-bb70-25cb11c26a6d', name: 'Respond Auth Success',
  },
  {
    parameters: { respondWith: 'json', responseBody: '={{ { message: $json.message, code: $json.code } }}', options: { responseCode: '={{ $json.statusCode }}' } },
    type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.4, position: [130, -150],
    id: 'cdf67b19-e373-4b46-94d3-6a0e6880f2fb', name: 'Respond Auth Error',
  },
  {
    parameters: { httpMethod: 'POST', path: 'sunaar-bullion-events', responseMode: 'responseNode', options: {} },
    type: 'n8n-nodes-base.webhook', typeVersion: 2.1, position: [-1480, 360],
    id: '9dc17d9d-4298-4d6e-9614-a87f32219599', name: 'Order Event Webhook',
    webhookId: '13edb60b-c33f-460a-9a41-a052ea876a78',
  },
  googleRead({ id: 'bd12107c-850d-4efc-92d1-2cedb24561d5', name: 'Read Device Bindings', sheet: '_Device_Bindings', position: [-1260, 360] }),
  googleRead({ id: '3f9752c4-3436-4cdc-85f9-735ae232b8d0', name: 'Read Vendors For Event', sheet: 'Vendors', position: [-1040, 360] }),
  googleRead({ id: '9c815ea9-7bbd-4e2b-b6d8-93b5456909c1', name: 'Read Vendor Attempts', sheet: 'Vendor_Attempts', position: [-820, 360] }),
  googleRead({ id: '88cc93be-60c1-4ad9-b0e4-04048ad72482', name: 'Read Live Rates For Event', sheet: 'Live_Rates', position: [-600, 360] }),
  {
    parameters: { jsCode: eventCode }, type: 'n8n-nodes-base.code', typeVersion: 2, position: [-370, 360],
    id: 'd9b588a2-e487-4be4-9791-b2566c1bd4e2', name: 'Verify Signed Order Event',
  },
  {
    parameters: { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 }, conditions: [{ id: 'event-ok', leftValue: '={{ $json.accepted }}', rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' }, options: {} },
    type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [-130, 360],
    id: 'c08da99a-17d2-426a-a6a1-d9d5bbfe5c2a', name: 'Event Accepted?',
  },
  {
    parameters: { conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'strict', version: 2 }, conditions: [{ id: 'event-duplicate', leftValue: '={{ $json.duplicate }}', rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' }, options: {} },
    type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [130, 280],
    id: '41950c04-5385-42c2-9682-f1a783f36cd0', name: 'Duplicate Event?',
  },
  googleUpsert({ id: '38685436-08b8-4edc-971f-c010f9c0a5c2', name: 'Upsert Vendor Attempt', sheet: 'Vendor_Attempts', position: [390, 430], names: attemptColumns, match: 'Event_ID', sourceNode: 'Verify Signed Order Event' }),
  googleUpsert({ id: 'a3cd7a29-7964-4ad7-a44f-24cf7143866f', name: 'Update Device Sequence', sheet: '_Device_Bindings', position: [650, 430], names: bindingColumns, match: 'Binding_ID', sourceNode: 'Verify Signed Order Event' }),
  {
    parameters: { respondWith: 'json', responseBody: "={{ $('Verify Signed Order Event').first().json.Source === 'SUNAAR_ANDROID_QUOTE' ? { status: 'QUOTE_RECORDED', eventId: $('Verify Signed Order Event').first().json.Event_ID, attemptId: $('Verify Signed Order Event').first().json.Attempt_ID, productKey: $('Verify Signed Order Event').first().json.Product_Key, productName: $('Verify Signed Order Event').first().json.Product, quantity: String($('Verify Signed Order Event').first().json.Response_Quantity), quantityGrams: String($('Verify Signed Order Event').first().json.Quantity_Grams), quantityUnit: $('Verify Signed Order Event').first().json.Quantity_Unit, quotedPrice: String($('Verify Signed Order Event').first().json.Rate), quotedAt: $('Verify Signed Order Event').first().json.Quoted_At_UTC, serverTime: $('Verify Signed Order Event').first().json.Server_Time_UTC } : { status: $('Verify Signed Order Event').first().json.Sync_Status, eventId: $('Verify Signed Order Event').first().json.Event_ID, code: $('Verify Signed Order Event').first().json.code, duplicate: false, lastSequence: $('Verify Signed Order Event').first().json.lastSequence } }}", options: { responseCode: 200 } },
    type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.4, position: [910, 430],
    id: 'ab41c2e0-a11a-46aa-9cb1-0eb489427558', name: 'Respond Event Success',
  },
  {
    parameters: { respondWith: 'json', responseBody: "={{ $('Verify Signed Order Event').first().json.Source === 'SUNAAR_ANDROID_QUOTE' ? { status: 'QUOTE_RECORDED', eventId: $('Verify Signed Order Event').first().json.Event_ID, attemptId: $('Verify Signed Order Event').first().json.Attempt_ID, productKey: $('Verify Signed Order Event').first().json.Product_Key, productName: $('Verify Signed Order Event').first().json.Product, quantity: String($('Verify Signed Order Event').first().json.Response_Quantity), quantityGrams: String($('Verify Signed Order Event').first().json.Quantity_Grams), quantityUnit: $('Verify Signed Order Event').first().json.Quantity_Unit, quotedPrice: String($('Verify Signed Order Event').first().json.Rate), quotedAt: $('Verify Signed Order Event').first().json.Quoted_At_UTC, serverTime: $('Verify Signed Order Event').first().json.Server_Time_UTC, duplicate: true } : { code: $('Verify Signed Order Event').first().json.code, eventId: $('Verify Signed Order Event').first().json.Event_ID, message: $('Verify Signed Order Event').first().json.message, duplicate: true, lastSequence: $('Verify Signed Order Event').first().json.lastSequence } }}", options: { responseCode: "={{ $('Verify Signed Order Event').first().json.Source === 'SUNAAR_ANDROID_QUOTE' ? 200 : 409 }}" } },
    type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.4, position: [390, 220],
    id: '13a05b2c-d01e-4e4e-b04b-a134d6160e8c', name: 'Respond Event Duplicate',
  },
  {
    parameters: { respondWith: 'json', responseBody: '={{ { message: $json.message, code: $json.code, eventId: $json.Event_ID || null, lastSequence: $json.lastSequence } }}', options: { responseCode: '={{ $json.statusCode }}' } },
    type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.4, position: [130, 560],
    id: '9bed6535-d37d-4637-9cd1-8b6f9f792b80', name: 'Respond Event Error',
  },
  {
    parameters: {
      content: '## Sunaar – minimal secure collector v10\n\n- Existing paths stay unchanged: `/webhook/sunaar-bullion-auth` and `/webhook/sunaar-bullion-events`.\n- `LIST_VENDORS` is public and reads the active `Vendors` rows on every call.\n- A new P-256 device may self-enroll to one selected active vendor; Device_ID is derived from the public key and becomes vendor-locked.\n- Possession of the APK therefore permits selecting an active vendor. Deactivate a vendor or its exact device binding to revoke access.\n- Reinstalling creates a new key-derived Device_ID and a new unique Binding_ID; no approval row is required.\n- Tokens are hashed, expiring and bound to one vendor, device, key and Binding_ID.\n- `GET_LIVE_PRODUCTS` requires one active, non-expired bound device token.\n- Live products use only the newest `Live_Rates` batch and server-side `Sell_Rate` BUY quotes.\n- New `SUNAAR_ANDROID_QUOTE` events sign whole grams as quantity + quantityGrams with quantityUnit `GM`; client names/prices are ignored.\n- Legacy v9 quote lots are converted only from one explicit product-size label; actual Arihant attempt/order quantities remain raw grams.\n- Quote ACKs return quantity, quantityGrams, quantityUnit, quoted rate/time and mandatory serverTime.\n- Exact quote retries are acknowledged from the stored row before freshness/current-contract checks.\n- New quote events require fresh RFC3339 UTC timestamps; quotes older than 3 minutes fail closed.\n- Hidden technical columns Y/Z are Quantity_Unit/Binding_ID; `_Device_Bindings` column J is Binding_ID.\n- Google Sheets operations are non-atomic: keep production concurrency at 1.',
      height: 440, width: 520, color: 5,
    },
    type: 'n8n-nodes-base.stickyNote', typeVersion: 1, position: [650, -300],
    id: 'ce3dd696-b250-4d94-9b77-ecc209d2821e', name: 'Security Setup Note',
  },
];

const connections = {
  'Auth Webhook': { main: [[{ node: 'Read Vendors', type: 'main', index: 0 }]] },
  'Read Vendors': { main: [[{ node: 'Read Device Bindings For Pairing', type: 'main', index: 0 }]] },
  'Read Device Bindings For Pairing': { main: [[{ node: 'Read Live Rates For Products', type: 'main', index: 0 }]] },
  'Read Live Rates For Products': { main: [[{ node: 'Generate Pairing Token', type: 'main', index: 0 }]] },
  'Generate Pairing Token': { main: [[{ node: 'Handle Auth Request', type: 'main', index: 0 }]] },
  'Handle Auth Request': { main: [[{ node: 'Auth Approved?', type: 'main', index: 0 }]] },
  'Auth Approved?': { main: [[{ node: 'Pair Device?', type: 'main', index: 0 }], [{ node: 'Respond Auth Error', type: 'main', index: 0 }]] },
  'Pair Device?': { main: [[{ node: 'Upsert Device Binding', type: 'main', index: 0 }], [{ node: 'Respond Auth Success', type: 'main', index: 0 }]] },
  'Upsert Device Binding': { main: [[{ node: 'Respond Auth Success', type: 'main', index: 0 }]] },
  'Order Event Webhook': { main: [[{ node: 'Read Device Bindings', type: 'main', index: 0 }]] },
  'Read Device Bindings': { main: [[{ node: 'Read Vendors For Event', type: 'main', index: 0 }]] },
  'Read Vendors For Event': { main: [[{ node: 'Read Vendor Attempts', type: 'main', index: 0 }]] },
  'Read Vendor Attempts': { main: [[{ node: 'Read Live Rates For Event', type: 'main', index: 0 }]] },
  'Read Live Rates For Event': { main: [[{ node: 'Verify Signed Order Event', type: 'main', index: 0 }]] },
  'Verify Signed Order Event': { main: [[{ node: 'Event Accepted?', type: 'main', index: 0 }]] },
  'Event Accepted?': { main: [[{ node: 'Duplicate Event?', type: 'main', index: 0 }], [{ node: 'Respond Event Error', type: 'main', index: 0 }]] },
  'Duplicate Event?': { main: [[{ node: 'Respond Event Duplicate', type: 'main', index: 0 }], [{ node: 'Upsert Vendor Attempt', type: 'main', index: 0 }]] },
  'Upsert Vendor Attempt': { main: [[{ node: 'Update Device Sequence', type: 'main', index: 0 }]] },
  'Update Device Sequence': { main: [[{ node: 'Respond Event Success', type: 'main', index: 0 }]] },
};

const workflow = {
  name: 'Sunaar Bullion - Minimal Secure Vendor Collector v10',
  nodes,
  connections,
  pinData: {},
  active: false,
  settings: {
    executionOrder: 'v1',
    saveManualExecutions: false,
    saveDataErrorExecution: 'none',
    saveDataSuccessExecution: 'none',
    saveExecutionProgress: false,
    timezone: 'Asia/Calcutta',
  },
  versionId: '5e751839-2606-47af-a9b9-5eea05c8793f',
  meta: { templateCredsSetupCompleted: Boolean(sheetCredential) },
  tags: [],
};

const outputPath = resolve('n8n', 'sunaar-bullion-secure-collector.workflow.json');
writeFileSync(outputPath, `${JSON.stringify(workflow, null, 2)}\n`, 'utf8');
console.log(outputPath);
