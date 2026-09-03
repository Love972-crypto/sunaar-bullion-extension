import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash, webcrypto } from 'node:crypto';

const workflow = JSON.parse(await readFile(
  new URL('../n8n/sunaar-bullion-secure-collector.workflow.json', import.meta.url),
  'utf8',
));
const authCode = workflow.nodes.find((node) => node.name === 'Handle Auth Request')?.parameters?.jsCode;
const eventCode = workflow.nodes.find((node) => node.name === 'Verify Signed Order Event')?.parameters?.jsCode;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const executeAuth = new AsyncFunction('$', authCode);
const executeEvent = new AsyncFunction('$', eventCode);

const VENDOR_ATTEMPT_COLUMNS = [
  'Event_Time_IST', 'Vendor_Name', 'Product', 'Side', 'Quantity', 'Rate', 'Total',
  'Outcome', 'Error_Message', 'Received_At_IST', 'Event_Type', 'Mode', 'Order_ID',
  'Event_ID', 'Attempt_ID', 'Device_ID', 'Sequence', 'Vendor_ID', 'Source', 'Page_Path',
  'Signature_Status', 'Sync_Status', 'Quoted_At_IST', 'Scrip_Code', 'Quantity_Unit', 'Binding_ID',
];
const DEVICE_COLUMNS = [
  'Token_Hash', 'Vendor_ID', 'Device_ID', 'Public_Key_JWK', 'Expires_At',
  'Active', 'Last_Sequence', 'Paired_At', 'Last_Seen_At', 'Binding_ID',
];

function selectData(data) {
  return (name) => {
    const items = data[name] ?? [{ json: {} }];
    return {
      first: () => items[0],
      all: () => items,
    };
  };
}

function currentIstTimestamp(offsetMs = 0) {
  return new Date(Date.now() + offsetMs + 330 * 60 * 1000)
    .toISOString().slice(0, 19).replace('T', ' ');
}

function assertRfc3339Utc(value, label = 'timestamp') {
  assert.match(String(value), /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/, `${label} must be RFC3339 UTC`);
  assert.equal(Number.isFinite(Date.parse(value)), true, `${label} must parse to an instant`);
}

function liveRateRows(timestamp = currentIstTimestamp()) {
  return [
    { Timestamp_IST: timestamp, Scrip_Code: '2580', Product: 'Gold', Sell_Rate: 4638.6 },
    { Timestamp_IST: timestamp, Scrip_Code: '2581', Product: 'USD INR', Sell_Rate: 95.738 },
    { Timestamp_IST: timestamp, Scrip_Code: '2582', Product: 'GOLD COST', Sell_Rate: 163296 },
    { Timestamp_IST: timestamp, Scrip_Code: '2710', Product: 'GOLD 995 (1kg) IND-BIS T+0', Sell_Rate: 161333 },
    { Timestamp_IST: timestamp, Scrip_Code: '2692', Product: 'GOLD 999 INDIAN-BIS (100gm) T+0', Sell_Rate: 162083 },
    { Timestamp_IST: timestamp, Scrip_Code: '2711', Product: 'GOLD 995 (500gm) T+0', Sell_Rate: 161333 },
  ];
}

function productKey(scripCode, productName) {
  const normalized = String(productName).trim().replace(/\s+/g, ' ').toUpperCase();
  const version = createHash('sha256').update(normalized).digest('base64url').slice(0, 12);
  return `ARIHANT:${scripCode}:${version}`;
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function tokenHash(value) {
  return createHash('sha256').update(value).digest('base64url');
}

function canonicalDeviceJwk(jwk) {
  return { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, ext: true, key_ops: ['verify'] };
}

function deviceIdForJwk(jwk) {
  return `dev_${createHash('sha256').update(canonicalJson(canonicalDeviceJwk(jwk))).digest('base64url').slice(0, 24)}`;
}

function liveReadSession(overrides = {}) {
  const token = `live-read-token-${'r'.repeat(32)}`;
  return {
    token,
    binding: {
      Token_Hash: tokenHash(token),
      Vendor_ID: 'vendor_lovepreet_chains_001',
      Device_ID: 'dev_live_read_001',
      Binding_ID: 'bnd_live_read_001_1234567890',
      Public_Key_JWK: '{}',
      Expires_At: new Date(Date.now() + 60_000).toISOString(),
      Active: true,
      Last_Sequence: 0,
      ...overrides,
    },
  };
}

async function signedBody(envelope, privateKey) {
  const signature = await webcrypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(canonicalJson(envelope)),
  );
  return { ...envelope, signature: Buffer.from(signature).toString('base64url') };
}

async function eventFixture(overrides = {}) {
  const keys = await webcrypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const token = `minimal-token-${'x'.repeat(32)}`;
  const publicJwk = await webcrypto.subtle.exportKey('jwk', keys.publicKey);
  const device = {
    Token_Hash: tokenHash(token),
    Vendor_ID: 'vendor_lovepreet_chains_001',
    Device_ID: deviceIdForJwk(publicJwk),
    Binding_ID: 'bnd_minimal_policy_1234567890',
    Public_Key_JWK: JSON.stringify(canonicalDeviceJwk(publicJwk)),
    Expires_At: new Date(Date.now() + 60_000).toISOString(),
    Active: true,
    Last_Sequence: 0,
    Paired_At: '2026-08-24T05:00:00.000Z',
    Last_Seen_At: '2026-08-24T05:00:00.000Z',
    ...overrides.device,
  };
  const envelope = {
    schemaVersion: 1,
    eventId: 'evt_minimal_policy_12345678',
    deviceId: device.Device_ID,
    vendorId: device.Vendor_ID,
    vendorCode: device.Vendor_ID,
    vendorName: 'CLIENT NAME IS NEVER TRUSTED',
    sequence: 1,
    source: 'ARIHANT_ANDROID_BUY_ATTEMPT',
    capturedAt: '2026-08-24T06:15:01.000Z',
    attemptedAt: '2026-08-24T06:15:00.000Z',
    parserVersion: 'android-attempt-dom-2',
    extensionVersion: 'android-app-1.3.0',
    pagePath: '/client-controlled',
    attempt: {
      attemptId: 'att_550e8400-e29b-41d4-a716-446655440000',
      symbol: 'GOLD 995',
      side: 'BUY',
      quantity: '50',
      quotedPrice: '7145',
      mode: 'MARKET',
      status: 'ATTEMPTED',
      errorMessage: '',
    },
    ...overrides.envelope,
  };
  return { token, device, envelope, privateKey: keys.privateKey };
}

async function runEvent({ token, device, envelope, privateKey, ledger = [], vendors, headers, liveRates = [] }) {
  const data = {
    'Order Event Webhook': [{ json: {
      body: await signedBody(envelope, privateKey),
      headers: headers ?? { authorization: `Bearer ${token}` },
    } }],
    'Read Device Bindings': [{ json: device }],
    'Read Vendors For Event': (vendors ?? [{ Vendor_Name: 'Lovepreet Chains', Active: true }])
      .map((json) => ({ json })),
    'Read Vendor Attempts': ledger.map((json) => ({ json })),
    'Read Live Rates For Event': liveRates.map((json) => ({ json })),
  };
  const result = await executeEvent(selectData(data));
  return result[0].json;
}

test('workflow is minimal, portable, and adds Live_Rates as a read-only quote source', () => {
  assert.equal(workflow.name, 'Sunaar Bullion - Minimal Secure Vendor Collector v10');
  assert.equal(workflow.active, false);
  assert.equal(workflow.nodes.length, 25);
  const sheetNodes = workflow.nodes.filter((node) => node.type === 'n8n-nodes-base.googleSheets');
  assert.deepEqual(
    [...new Set(sheetNodes.map((node) => node.parameters.sheetName.value))].sort(),
    ['Live_Rates', 'Vendor_Attempts', 'Vendors', '_Device_Bindings'].sort(),
  );
  assert.equal(workflow.nodes.some((node) => ['Vendor_Orders', 'Test_Orders', 'Order_Attempts'].includes(node.parameters?.sheetName?.value)), false);
  assert.deepEqual(
    workflow.nodes.find((node) => node.name === 'Upsert Vendor Attempt').parameters.columns.schema.map(({ id }) => id),
    VENDOR_ATTEMPT_COLUMNS,
  );
  assert.deepEqual(
    workflow.nodes.find((node) => node.name === 'Upsert Device Binding').parameters.columns.schema.map(({ id }) => id),
    DEVICE_COLUMNS,
  );
  assert.deepEqual(
    workflow.nodes.find((node) => node.name === 'Upsert Device Binding').parameters.columns.matchingColumns,
    ['Binding_ID'],
  );
  assert.deepEqual(
    workflow.nodes.find((node) => node.name === 'Update Device Sequence').parameters.columns.matchingColumns,
    ['Binding_ID'],
  );
  const liveRateNodes = sheetNodes.filter((node) => node.parameters.sheetName.value === 'Live_Rates');
  assert.equal(liveRateNodes.length, 2);
  assert.equal(liveRateNodes.every((node) => !node.parameters.operation), true, 'Live_Rates must remain read-only');
  const quoteSuccessExpression = workflow.nodes.find((node) => node.name === 'Respond Event Success')
    .parameters.responseBody;
  assert.match(quoteSuccessExpression, /status: 'QUOTE_RECORDED'/);
  assert.match(quoteSuccessExpression, /productKey:/);
  assert.match(quoteSuccessExpression, /quotedAt:/);
  assert.match(quoteSuccessExpression, /serverTime:/);
  assert.match(quoteSuccessExpression, /quantityGrams:/);
  assert.match(quoteSuccessExpression, /quantityUnit:/);
  const duplicateResponse = workflow.nodes.find((node) => node.name === 'Respond Event Duplicate').parameters;
  assert.match(duplicateResponse.responseBody, /duplicate: true/);
  assert.match(duplicateResponse.responseBody, /serverTime:/);
  assert.match(String(duplicateResponse.options.responseCode), /SUNAAR_ANDROID_QUOTE.*200.*409/);
  for (const node of workflow.nodes.filter((item) => item.parameters?.jsCode)) {
    assert.doesNotThrow(() => new AsyncFunction('$', node.parameters.jsCode), `${node.name} JavaScript must compile`);
    assert.doesNotMatch(node.parameters.jsCode, /require\s*\(/, `${node.name} must stay Hostinger sandbox compatible`);
  }
});

test('LIST_VENDORS returns only sorted active vendor identifiers and names', async () => {
  const data = {
    'Auth Webhook': [{ json: { body: { kind: 'LIST_VENDORS', client: 'ANDROID-1.3.0' } } }],
    'Read Vendors': [
      { json: { Vendor_Name: 'Zed Gold', Active: true } },
      { json: { Vendor_Name: 'Alpha Gold', Active: 'YES' } },
      { json: { Vendor_Name: 'Inactive Gold', Active: false } },
    ],
    'Read Device Bindings For Pairing': [{ json: {} }],
    'Generate Pairing Token': [{ json: { pairingToken: 'a'.repeat(43) } }],
  };
  const result = (await executeAuth(selectData(data)))[0].json;
  assert.equal(result.authorized, true);
  assert.equal(result.pairing, false);
  assert.deepEqual(result.response, { vendors: [
    { vendor_id: 'vendor_alpha_gold_001', vendor_name: 'Alpha Gold', active: true },
    { vendor_id: 'vendor_zed_gold_001', vendor_name: 'Zed Gold', active: true },
  ] });
  assert.equal(JSON.stringify(result).includes('PIN'), false);
});

test('LIST_VENDORS fails closed when active display names are duplicated', async () => {
  const data = {
    'Auth Webhook': [{ json: { body: { kind: 'LIST_VENDORS', client: 'ANDROID-1.3.0' } } }],
    'Read Vendors': [
      { json: { Vendor_Name: 'Lovepreet   Chains', Active: true } },
      { json: { Vendor_Name: ' lovepreet chains ', Active: true } },
    ],
    'Read Device Bindings For Pairing': [{ json: {} }],
    'Generate Pairing Token': [{ json: { pairingToken: 'a'.repeat(43) } }],
  };
  const result = (await executeAuth(selectData(data)))[0].json;
  assert.equal(result.authorized, false);
  assert.equal(result.code, 'VENDOR_STATE_CONFLICT');
});

test('GET_LIVE_PRODUCTS requires one active non-expired bound device session', async (t) => {
  const session = liveReadSession();
  const base = {
    'Auth Webhook': [{ json: {
      body: { kind: 'GET_LIVE_PRODUCTS', client: 'ANDROID-1.3.0' },
      headers: { authorization: `Bearer ${session.token}` },
    } }],
    'Read Vendors': [{ json: { Vendor_Name: 'Lovepreet Chains', Active: true } }],
    'Read Device Bindings For Pairing': [{ json: session.binding }],
    'Read Live Rates For Products': liveRateRows().map((json) => ({ json })),
    'Generate Pairing Token': [{ json: { pairingToken: 'a'.repeat(43) } }],
  };
  await t.test('valid active bound token returns live products', async () => {
    const result = (await executeAuth(selectData(base)))[0].json;
    assert.equal(result.statusCode, 200);
    assert.equal(result.code, 'LIVE_PRODUCTS_LISTED');
    assert.ok(result.response.products.length > 0);
    assertRfc3339Utc(result.response.serverTime, 'GET_LIVE_PRODUCTS serverTime');
  });
  await t.test('missing bearer token is 401 TOKEN_REQUIRED', async () => {
    const result = (await executeAuth(selectData({
      ...base,
      'Auth Webhook': [{ json: { body: base['Auth Webhook'][0].json.body, headers: {} } }],
    })))[0].json;
    assert.equal(result.statusCode, 401);
    assert.equal(result.code, 'TOKEN_REQUIRED');
  });
  await t.test('unknown bearer token is 401 SESSION_INVALID', async () => {
    const result = (await executeAuth(selectData({
      ...base,
      'Auth Webhook': [{ json: {
        body: base['Auth Webhook'][0].json.body,
        headers: { authorization: `Bearer unknown-${'u'.repeat(32)}` },
      } }],
    })))[0].json;
    assert.equal(result.statusCode, 401);
    assert.equal(result.code, 'SESSION_INVALID');
  });
  await t.test('expired matching session is rejected', async () => {
    const result = (await executeAuth(selectData({
      ...base,
      'Read Device Bindings For Pairing': [{ json: {
        ...session.binding,
        Expires_At: new Date(Date.now() - 60_000).toISOString(),
      } }],
    })))[0].json;
    assert.equal(result.statusCode, 401);
    assert.equal(result.code, 'SESSION_INVALID');
  });
  await t.test('legacy session without Binding_ID must pair again before use', async () => {
    const result = (await executeAuth(selectData({
      ...base,
      'Read Device Bindings For Pairing': [{ json: { ...session.binding, Binding_ID: '' } }],
    })))[0].json;
    assert.equal(result.statusCode, 401);
    assert.equal(result.code, 'SESSION_REPAIR_REQUIRED');
  });
  await t.test('ambiguous token hash is a server state conflict', async () => {
    const result = (await executeAuth(selectData({
      ...base,
      'Read Device Bindings For Pairing': [
        { json: session.binding },
        { json: { ...session.binding, Device_ID: 'dev_live_read_duplicate' } },
      ],
    })))[0].json;
    assert.equal(result.statusCode, 500);
    assert.equal(result.code, 'DEVICE_STATE_CONFLICT');
  });
  await t.test('missing bound active vendor is a server state error', async () => {
    const result = (await executeAuth(selectData({ ...base, 'Read Vendors': [{ json: {} }] })))[0].json;
    assert.equal(result.statusCode, 500);
    assert.equal(result.code, 'VENDOR_STATE_INVALID');
  });
});

test('GET_LIVE_PRODUCTS returns only the global newest batch with server BUY quotes', async () => {
  const timestamp = currentIstTimestamp(-30_000);
  const expectedUtc = new Date(`${timestamp.replace(' ', 'T')}+05:30`).toISOString();
  const session = liveReadSession();
  const data = {
    'Auth Webhook': [{ json: {
      body: { kind: 'GET_LIVE_PRODUCTS', client: 'ANDROID-1.3.0' },
      headers: { authorization: `Bearer ${session.token}` },
    } }],
    'Read Vendors': [{ json: { Vendor_Name: 'Lovepreet Chains', Active: true } }],
    'Read Device Bindings For Pairing': [{ json: session.binding }],
    'Read Live Rates For Products': [
      { json: { Timestamp_IST: currentIstTimestamp(-90_000), Scrip_Code: '9999', Product: 'OLD PRODUCT (1kg)', Sell_Rate: 999 } },
      ...liveRateRows(timestamp).map((json) => ({ json })),
      { json: { Timestamp_IST: timestamp, Scrip_Code: '2710', Product: 'GOLD 995 (1kg) IND-BIS T+0', Sell_Rate: 161333 } },
    ],
    'Generate Pairing Token': [{ json: { pairingToken: 'a'.repeat(43) } }],
  };
  const result = (await executeAuth(selectData(data)))[0].json;
  assert.equal(result.authorized, true);
  assert.equal(result.code, 'LIVE_PRODUCTS_LISTED');
  assert.deepEqual(result.response.products.map(({ productKey, scripCode }) => [productKey, scripCode]), [
    [productKey('2710', 'GOLD 995 (1kg) IND-BIS T+0'), '2710'],
    [productKey('2692', 'GOLD 999 INDIAN-BIS (100gm) T+0'), '2692'],
    [productKey('2711', 'GOLD 995 (500gm) T+0'), '2711'],
  ]);
  assert.deepEqual(result.response.products.map(({ productSizeGrams }) => productSizeGrams), [1000, 100, 500]);
  assert.equal('lotSize' in result.response.products[0], false);
  assert.equal(result.response.products[0].latestPrice, '161333');
  assert.equal(result.response.products[0].quotedAt, expectedUtc);
  assertRfc3339Utc(result.response.serverTime, 'GET_LIVE_PRODUCTS serverTime');
  assert.equal('quotedAtIst' in result.response.products[0], false);
  assert.equal(JSON.stringify(result).includes('OLD PRODUCT'), false);
  assert.equal(JSON.stringify(result).includes('USD INR'), false);
});

test('GET_LIVE_PRODUCTS keeps size-less and ambiguous-size products selectable', async () => {
  const timestamp = currentIstTimestamp(-20_000);
  const session = liveReadSession();
  const rows = [
    ...liveRateRows(timestamp),
    { Timestamp_IST: timestamp, Scrip_Code: '2800', Product: 'SILVER FINE T+0', Sell_Rate: 195000 },
    { Timestamp_IST: timestamp, Scrip_Code: '2801', Product: 'GOLD COMBO 100gm + 1kg', Sell_Rate: 162500 },
  ];
  const result = (await executeAuth(selectData({
    'Auth Webhook': [{ json: {
      body: { kind: 'GET_LIVE_PRODUCTS', client: 'ANDROID-1.5.0' },
      headers: { authorization: `Bearer ${session.token}` },
    } }],
    'Read Vendors': [{ json: { Vendor_Name: 'Lovepreet Chains', Active: true } }],
    'Read Device Bindings For Pairing': [{ json: session.binding }],
    'Read Live Rates For Products': rows.map((json) => ({ json })),
    'Generate Pairing Token': [{ json: { pairingToken: 'a'.repeat(43) } }],
  })))[0].json;
  assert.equal(result.authorized, true);
  const sizeLess = result.response.products.find(({ scripCode }) => scripCode === '2800');
  const ambiguous = result.response.products.find(({ scripCode }) => scripCode === '2801');
  assert.ok(sizeLess);
  assert.ok(ambiguous);
  assert.equal('productSizeGrams' in sizeLess, false);
  assert.equal('productSizeGrams' in ambiguous, false);
});

test('GET_LIVE_PRODUCTS fails closed for stale or conflicting newest data', async (t) => {
  const session = liveReadSession();
  const base = {
    'Auth Webhook': [{ json: {
      body: { kind: 'GET_LIVE_PRODUCTS', client: 'ANDROID-1.3.0' },
      headers: { authorization: `Bearer ${session.token}` },
    } }],
    'Read Vendors': [{ json: { Vendor_Name: 'Lovepreet Chains', Active: true } }],
    'Read Device Bindings For Pairing': [{ json: session.binding }],
    'Generate Pairing Token': [{ json: { pairingToken: 'a'.repeat(43) } }],
  };
  await t.test('stale global batch is unavailable', async () => {
    const result = (await executeAuth(selectData({
      ...base,
      'Read Live Rates For Products': liveRateRows(currentIstTimestamp(-4 * 60_000)).map((json) => ({ json })),
    })))[0].json;
    assert.equal(result.authorized, false);
    assert.equal(result.statusCode, 503);
    assert.equal(result.code, 'LIVE_RATES_STALE');
  });
  await t.test('same-scrip conflict in newest batch is invalid', async () => {
    const timestamp = currentIstTimestamp(-30_000);
    const rows = liveRateRows(timestamp);
    rows.push({ Timestamp_IST: timestamp, Scrip_Code: '2710', Product: 'GOLD 995 (1kg) IND-BIS T+0', Sell_Rate: 161334 });
    const result = (await executeAuth(selectData({
      ...base,
      'Read Live Rates For Products': rows.map((json) => ({ json })),
    })))[0].json;
    assert.equal(result.authorized, false);
    assert.equal(result.statusCode, 500);
    assert.equal(result.code, 'LIVE_RATE_BATCH_CONFLICT');
  });
  await t.test('duplicate normalized product names across scrips are invalid', async () => {
    const timestamp = currentIstTimestamp(-30_000);
    const rows = liveRateRows(timestamp);
    rows.push({ Timestamp_IST: timestamp, Scrip_Code: '9998', Product: '  gold 995 (1kg)   ind-bis t+0 ', Sell_Rate: 161333 });
    const result = (await executeAuth(selectData({
      ...base,
      'Read Live Rates For Products': rows.map((json) => ({ json })),
    })))[0].json;
    assert.equal(result.authorized, false);
    assert.equal(result.statusCode, 500);
    assert.equal(result.code, 'LIVE_PRODUCTS_CONFLICT');
  });
  await t.test('unsupported Sheet date shapes fail closed', async () => {
    const result = (await executeAuth(selectData({
      ...base,
      'Read Live Rates For Products': liveRateRows('24.08.2026 13:23:45').map((json) => ({ json })),
    })))[0].json;
    assert.equal(result.authorized, false);
    assert.equal(result.statusCode, 500);
    assert.equal(result.code, 'LIVE_RATE_TIMESTAMP_INVALID');
  });
});

test('Device_ID derivation matches Android SecureIdentity canonical public JWK', () => {
  const publicKey = {
    kty: 'EC',
    crv: 'P-256',
    x: 'axfR8uEsQkf4vOblY6RA8ncDfYEt6zOg9KE5RdiYwpY',
    y: 'T-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU',
    ext: true,
    key_ops: ['verify'],
  };
  assert.equal(deviceIdForJwk(publicKey), 'dev_ONkTHQqnOPrFc7XUw1Oq6hul');
  assert.equal(canonicalJson(canonicalDeviceJwk(publicKey)),
    '{"crv":"P-256","ext":true,"key_ops":["verify"],"kty":"EC",' +
    '"x":"axfR8uEsQkf4vOblY6RA8ncDfYEt6zOg9KE5RdiYwpY",' +
    '"y":"T-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU"}');
});

test('PAIR_DEVICE zero-touch enrolls a key-derived device and renews the exact binding', async () => {
  const keys = await webcrypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const publicKey = await webcrypto.subtle.exportKey('jwk', keys.publicKey);
  const deviceId = deviceIdForJwk(publicKey);
  const data = {
    'Auth Webhook': [{ json: { body: {
      kind: 'PAIR_DEVICE',
      vendor_id: 'vendor_lovepreet_chains_001',
      device_id: deviceId,
      public_key_jwk: publicKey,
      client: 'ANDROID-1.3.0',
    } } }],
    'Read Vendors': [{ json: { Vendor_Name: 'Lovepreet Chains', Active: true } }],
    'Read Device Bindings For Pairing': [{ json: {} }],
    'Generate Pairing Token': [{ json: { pairingToken: 'b'.repeat(43) } }],
  };
  const result = (await executeAuth(selectData(data)))[0].json;
  assert.equal(result.authorized, true);
  assert.equal(result.pairing, true);
  assert.equal(result.response.vendor.vendor_id, 'vendor_lovepreet_chains_001');
  assert.equal(result.response.vendor.vendor_name, 'Lovepreet Chains');
  assert.equal(result.response.last_sequence, 0);
  assert.equal(result.Vendor_ID, 'vendor_lovepreet_chains_001');
  assert.equal(result.Device_ID, deviceId);
  assert.match(result.Binding_ID, /^bnd_[A-Za-z0-9_-]{20,60}$/);
  assert.equal('Vendor_Name' in result, false);
  assert.equal(JSON.stringify(result).includes('pin'), false);

  data['Read Device Bindings For Pairing'] = [{ json: { ...result, Active: true, Last_Sequence: 7 } }];
  data['Generate Pairing Token'] = [{ json: { pairingToken: 'd'.repeat(43) } }];
  const repaired = (await executeAuth(selectData(data)))[0].json;
  assert.equal(repaired.authorized, true);
  assert.equal(repaired.Public_Key_JWK, result.Public_Key_JWK);
  assert.equal(repaired.Binding_ID, result.Binding_ID);
  assert.equal(repaired.response.last_sequence, 7);
  assert.notEqual(repaired.Token_Hash, result.Token_Hash);

  data['Read Device Bindings For Pairing'] = [
    { json: { ...result, Binding_ID: '', Token_Hash: 'l'.repeat(43), Active: true } },
    { json: { ...repaired, Active: true } },
  ];
  data['Generate Pairing Token'] = [{ json: { pairingToken: 'e'.repeat(43) } }];
  const renewedPastLegacyClone = (await executeAuth(selectData(data)))[0].json;
  assert.equal(renewedPastLegacyClone.authorized, true);
  assert.equal(renewedPastLegacyClone.Binding_ID, repaired.Binding_ID);

  data['Read Vendors'].push({ json: { Vendor_Name: 'Other Vendor', Active: true } });
  data['Read Device Bindings For Pairing'] = [{ json: { ...result, Active: true } }];
  data['Auth Webhook'][0].json.body.vendor_id = 'vendor_other_vendor_001';
  const rebound = (await executeAuth(selectData(data)))[0].json;
  assert.equal(rebound.authorized, false);
  assert.equal(rebound.code, 'DEVICE_VENDOR_LOCKED');

  data['Auth Webhook'][0].json.body.vendor_id = 'vendor_lovepreet_chains_001';
  data['Read Device Bindings For Pairing'] = [{ json: { ...result, Active: false } }];
  const revoked = (await executeAuth(selectData(data)))[0].json;
  assert.equal(revoked.authorized, false);
  assert.equal(revoked.code, 'DEVICE_REVOKED');

  const otherKeys = await webcrypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const otherPublicKey = await webcrypto.subtle.exportKey('jwk', otherKeys.publicKey);
  data['Read Device Bindings For Pairing'] = [{ json: { ...result, Active: true } }];
  data['Auth Webhook'][0].json.body.public_key_jwk = otherPublicKey;
  data['Auth Webhook'][0].json.body.device_id = deviceIdForJwk(otherPublicKey);
  const rekey = (await executeAuth(selectData(data)))[0].json;
  assert.equal(rekey.authorized, true);
  assert.notEqual(rekey.Binding_ID, result.Binding_ID);
  assert.notEqual(rekey.Device_ID, result.Device_ID);
});

test('PAIR_DEVICE rejects a claimed Device_ID that does not match the public key', async () => {
  const keys = await webcrypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
  );
  const data = {
    'Auth Webhook': [{ json: { body: {
      kind: 'PAIR_DEVICE',
      vendor_id: 'vendor_lovepreet_chains_001',
      device_id: 'android-device-unknown',
      public_key_jwk: await webcrypto.subtle.exportKey('jwk', keys.publicKey),
      client: 'ANDROID-1.3.0',
    } } }],
    'Read Vendors': [{ json: { Vendor_Name: 'Lovepreet Chains', Active: true } }],
    'Read Device Bindings For Pairing': [{ json: {} }],
    'Generate Pairing Token': [{ json: { pairingToken: 'c'.repeat(43) } }],
  };
  const result = (await executeAuth(selectData(data)))[0].json;
  assert.equal(result.authorized, false);
  assert.equal(result.pairing, false);
  assert.equal(result.statusCode, 409);
  assert.equal(result.code, 'DEVICE_KEY_MISMATCH');
  assert.equal('Token_Hash' in result, false);
});

test('signed ATTEMPT and ERROR rows use the server vendor name and one ledger schema', async () => {
  const input = await eventFixture();
  const attempt = await runEvent(input);
  assert.equal(attempt.accepted, true);
  assert.equal(attempt.code, 'ATTEMPT_REPORTED');
  assert.equal(attempt.Event_Type, 'ATTEMPT');
  assert.equal(attempt.Vendor_Name, 'Lovepreet Chains');
  assert.equal(attempt.Product, 'GOLD 995');
  assert.equal(attempt.Rate, 7145);
  assert.equal(attempt.Total, '');
  assert.equal(attempt.Page_Path, '/www/BuySell.htm');
  assert.equal(attempt.Signature_Status, 'VERIFIED');
  assert.equal(attempt.Sync_Status, 'ATTEMPT_REPORTED');

  const errorEnvelope = {
    ...input.envelope,
    eventId: 'evt_minimal_error_12345678',
    sequence: 2,
    attempt: { ...input.envelope.attempt, status: 'ERROR', errorMessage: '=Insufficient balance' },
  };
  const error = await runEvent({
    ...input,
    device: { ...input.device, Last_Sequence: 1 },
    envelope: errorEnvelope,
    ledger: [attempt],
  });
  assert.equal(error.accepted, true);
  assert.equal(error.code, 'ERROR_REPORTED');
  assert.equal(error.Event_Type, 'ERROR');
  assert.equal(error.Error_Message, "'=Insufficient balance");
});

test('actual Arihant attempt quantity remains raw grams and is never multiplied by label size', async () => {
  const input = await eventFixture();
  const result = await runEvent({
    ...input,
    envelope: {
      ...input.envelope,
      eventId: 'evt_raw_grams_attempt_12345678',
      attempt: {
        ...input.envelope.attempt,
        symbol: 'GOLD 995 (1kg) IND-BIS T+0',
        quantity: '500',
      },
    },
  });
  assert.equal(result.accepted, true);
  assert.equal(result.Quantity, 500);
  assert.equal(result.Quantity_Grams, 500);
  assert.equal(result.Quantity_Unit, 'GM');
});

test('signed Android quote submit records the newest server quote and ignores client product/price', async () => {
  const input = await eventFixture();
  const timestamp = currentIstTimestamp(-30_000);
  const expectedUtc = new Date(`${timestamp.replace(' ', 'T')}+05:30`).toISOString();
  const envelope = {
    ...input.envelope,
    source: 'SUNAAR_ANDROID_QUOTE',
    capturedAt: new Date().toISOString(),
    attemptedAt: new Date().toISOString(),
    pagePath: '/attacker-controlled',
    attempt: {
      attemptId: 'att_quote_submit_12345678',
      status: 'QUOTE_SUBMITTED',
      mode: 'INTENT',
      side: 'BUY',
      productKey: productKey('2710', 'GOLD 995 (1kg) IND-BIS T+0'),
      scripCode: '2710',
      quantity: '500',
      quantityGrams: '500',
      quantityUnit: 'GM',
      productName: '=CLIENT PRODUCT',
      quotedPrice: '1',
    },
  };
  const result = await runEvent({ ...input, envelope, liveRates: liveRateRows(timestamp) });
  assert.equal(result.accepted, true);
  assert.equal(result.code, 'QUOTE_RECORDED');
  assert.equal(result.Sync_Status, 'QUOTE_RECORDED');
  assert.equal(result.Event_Type, 'QUOTE_SUBMITTED');
  assert.equal(result.Outcome, 'QUOTE_SUBMITTED');
  assert.equal(result.Mode, 'INTENT');
  assert.equal(result.Product, 'GOLD 995 (1kg) IND-BIS T+0');
  assert.equal(result.Quantity, 500);
  assert.equal(result.Quantity_Grams, 500);
  assert.equal(result.Response_Quantity, 500);
  assert.equal(result.Quantity_Unit, 'GM');
  assert.equal(result.Rate, 161333);
  assert.equal(result.Total, '');
  assert.equal(result.Quoted_At_IST, timestamp);
  assert.equal(result.Quoted_At_UTC, expectedUtc);
  assert.equal(result.Product_Key, productKey('2710', 'GOLD 995 (1kg) IND-BIS T+0'));
  assert.equal(result.Scrip_Code, '2710');
  assert.equal(result.Page_Path, '/sunaar/purchase-intent');
  assert.equal(result.Vendor_Name, 'Lovepreet Chains');
  assertRfc3339Utc(result.Server_Time_UTC, 'fresh QUOTE_RECORDED serverTime');
});

test('exact signed quote retry returns the stored ACK before current quote resolution', async () => {
  const input = await eventFixture();
  const timestamp = currentIstTimestamp(-30_000);
  const envelope = {
    ...input.envelope,
    source: 'SUNAAR_ANDROID_QUOTE',
    capturedAt: new Date().toISOString(),
    attemptedAt: new Date().toISOString(),
    attempt: {
      attemptId: 'att_quote_retry_12345678',
      status: 'QUOTE_SUBMITTED',
      mode: 'INTENT',
      side: 'BUY',
      productKey: productKey('2710', 'GOLD 995 (1kg) IND-BIS T+0'),
      scripCode: '2710',
      quantity: '2',
    },
  };
  const recorded = await runEvent({ ...input, envelope, liveRates: liveRateRows(timestamp) });
  assert.equal(recorded.Quantity, 2000, 'legacy two lots of the 1kg product are stored as grams');
  assert.equal(recorded.Response_Quantity, 2, 'legacy ACK quantity remains lots');
  assert.equal(recorded.Quantity_Grams, 2000);
  assert.equal(recorded.Quantity_Unit, 'GM');
  const retry = await runEvent({
    ...input,
    device: { ...input.device, Last_Sequence: 1 },
    envelope,
    ledger: [{ ...recorded, Binding_ID: '', Quantity_Unit: 'GM' }],
    liveRates: [],
  });
  assert.equal(retry.accepted, true);
  assert.equal(retry.duplicate, true);
  assert.equal(retry.statusCode, 200);
  assert.equal(retry.code, 'QUOTE_RECORDED');
  assert.equal(retry.Event_ID, envelope.eventId);
  assert.equal(retry.Attempt_ID, envelope.attempt.attemptId);
  assert.equal(retry.Product_Key, envelope.attempt.productKey);
  assert.equal(retry.Product, recorded.Product);
  assert.equal(retry.Quantity, recorded.Quantity);
  assert.equal(retry.Response_Quantity, 2);
  assert.equal(retry.Quantity_Grams, 2000);
  assert.equal(retry.Quantity_Unit, 'GM');
  assert.equal(retry.Rate, recorded.Rate);
  assert.equal(retry.Quoted_At_IST, recorded.Quoted_At_IST);
  assert.equal(retry.Quoted_At_UTC, recorded.Quoted_At_UTC);
  assertRfc3339Utc(retry.Server_Time_UTC, 'duplicate QUOTE_RECORDED serverTime');

  const oldEnvelope = {
    ...envelope,
    eventId: 'evt_quote_retry_old_12345678',
    sequence: 2,
    attemptedAt: '2026-08-24T07:53:45.000Z',
    capturedAt: '2026-08-24T07:53:45.000Z',
    attempt: { ...envelope.attempt, attemptId: 'att_quote_retry_old_12345678' },
  };
  const oldStored = {
    ...recorded,
    Event_ID: oldEnvelope.eventId,
    Attempt_ID: oldEnvelope.attempt.attemptId,
    Sequence: oldEnvelope.sequence,
    Event_Time_IST: '8/24/2026 1:23:45 PM',
  };
  const oldRetry = await runEvent({
    ...input,
    device: { ...input.device, Last_Sequence: 2 },
    envelope: oldEnvelope,
    ledger: [oldStored],
    liveRates: [],
  });
  assert.equal(oldRetry.accepted, true);
  assert.equal(oldRetry.duplicate, true);
  assert.equal(oldRetry.statusCode, 200);
  assert.equal(oldRetry.code, 'QUOTE_RECORDED');
  assert.equal(oldRetry.Event_ID, oldEnvelope.eventId);
  assert.equal(oldRetry.Event_Time_IST, undefined);
  assertRfc3339Utc(oldRetry.Server_Time_UTC, 'old stored retry serverTime');

  const conflict = await runEvent({
    ...input,
    device: { ...input.device, Last_Sequence: 1 },
    envelope: { ...envelope, attempt: { ...envelope.attempt, quantity: '3' } },
    ledger: [recorded],
    liveRates: [],
  });
  assert.equal(conflict.accepted, false);
  assert.equal(conflict.code, 'EVENT_ID_CONFLICT');
  assert.equal(conflict.statusCode, 422);
});

test('Android quote submit fails closed on identity, quantity, staleness, and missing attemptedAt', async (t) => {
  const input = await eventFixture();
  const baseEnvelope = {
    ...input.envelope,
    source: 'SUNAAR_ANDROID_QUOTE',
    capturedAt: new Date().toISOString(),
    attemptedAt: new Date().toISOString(),
    attempt: {
      attemptId: 'att_quote_submit_12345678',
      status: 'QUOTE_SUBMITTED',
      mode: 'INTENT',
      side: 'BUY',
      productKey: productKey('2710', 'GOLD 995 (1kg) IND-BIS T+0'),
      scripCode: '2710',
      quantity: '2',
    },
  };
  await t.test('productKey and scripCode must match', async () => {
    const result = await runEvent({
      ...input,
      envelope: { ...baseEnvelope, attempt: { ...baseEnvelope.attempt, productKey: productKey('2692', 'GOLD 999 INDIAN-BIS (100gm) T+0') } },
      liveRates: liveRateRows(),
    });
    assert.equal(result.accepted, false);
    assert.equal(result.code, 'PRODUCT_KEY_INVALID');
  });
  await t.test('rolled contract key is a 409 and writes nothing', async () => {
    const result = await runEvent({
      ...input,
      envelope: {
        ...baseEnvelope,
        attempt: {
          ...baseEnvelope.attempt,
          productKey: productKey('2710', 'GOLD 995 (1kg) IND-BIS 24th AUG'),
        },
      },
      liveRates: liveRateRows(),
    });
    assert.equal(result.accepted, false);
    assert.equal(result.statusCode, 409);
    assert.equal(result.code, 'PRODUCT_ROLLED');
  });
  await t.test('new gram quantity fields must be canonical, matching and bounded', async () => {
    const result = await runEvent({
      ...input,
      envelope: { ...baseEnvelope, attempt: {
        ...baseEnvelope.attempt,
        quantity: '500', quantityGrams: '501', quantityUnit: 'GM',
      } },
      liveRates: liveRateRows(),
    });
    assert.equal(result.accepted, false);
    assert.equal(result.code, 'QUOTE_QUANTITY_INVALID');

    const overLimit = await runEvent({
      ...input,
      envelope: { ...baseEnvelope, attempt: {
        ...baseEnvelope.attempt,
        quantity: '1000001', quantityGrams: '1000001', quantityUnit: 'GM',
      } },
      liveRates: liveRateRows(),
    });
    assert.equal(overLimit.accepted, false);
    assert.equal(overLimit.code, 'QUOTE_QUANTITY_INVALID');

    const wrongUnit = await runEvent({
      ...input,
      envelope: { ...baseEnvelope, attempt: {
        ...baseEnvelope.attempt,
        quantity: '500', quantityGrams: '500', quantityUnit: 'KG',
      } },
      liveRates: liveRateRows(),
    });
    assert.equal(wrongUnit.accepted, false);
    assert.equal(wrongUnit.code, 'QUOTE_QUANTITY_INVALID');
  });
  await t.test('legacy lots fail closed when product size is ambiguous', async () => {
    const timestamp = currentIstTimestamp(-20_000);
    const ambiguousName = 'GOLD COMBO 100gm + 1kg';
    const result = await runEvent({
      ...input,
      envelope: { ...baseEnvelope, attempt: {
        ...baseEnvelope.attempt,
        productKey: productKey('2801', ambiguousName),
        scripCode: '2801',
        quantity: '2',
      } },
      liveRates: [{ Timestamp_IST: timestamp, Scrip_Code: '2801', Product: ambiguousName, Sell_Rate: 162500 }],
    });
    assert.equal(result.accepted, false);
    assert.equal(result.code, 'QUOTE_PRODUCT_SIZE_INVALID');
  });
  await t.test('live batch older than three minutes is rejected', async () => {
    const result = await runEvent({
      ...input,
      envelope: baseEnvelope,
      liveRates: liveRateRows(currentIstTimestamp(-4 * 60_000)),
    });
    assert.equal(result.accepted, false);
    assert.equal(result.statusCode, 503);
    assert.equal(result.code, 'LIVE_RATES_STALE');
  });
  await t.test('attemptedAt is required even when capturedAt exists', async () => {
    const { attemptedAt: ignoredAttemptedAt, ...withoutAttemptedAt } = baseEnvelope;
    const result = await runEvent({ ...input, envelope: withoutAttemptedAt, liveRates: liveRateRows() });
    assert.equal(result.accepted, false);
    assert.equal(result.code, 'ATTEMPT_TIME_INVALID');
  });
  await t.test('capturedAt is required even when attemptedAt exists', async () => {
    const { capturedAt: ignoredCapturedAt, ...withoutCapturedAt } = baseEnvelope;
    const result = await runEvent({ ...input, envelope: withoutCapturedAt, liveRates: liveRateRows() });
    assert.equal(result.accepted, false);
    assert.equal(result.code, 'ATTEMPT_TIME_INVALID');
  });
  await t.test('an unrecorded quote older than five minutes is definitively stale', async () => {
    const staleAt = new Date(Date.now() - 6 * 60_000).toISOString();
    const result = await runEvent({
      ...input,
      envelope: { ...baseEnvelope, attemptedAt: staleAt, capturedAt: staleAt },
      liveRates: liveRateRows(),
    });
    assert.equal(result.accepted, false);
    assert.equal(result.statusCode, 409);
    assert.equal(result.code, 'QUOTE_EVENT_STALE');
  });
  await t.test('an unrecorded quote more than sixty seconds in the future is stale', async () => {
    const futureAt = new Date(Date.now() + 90_000).toISOString();
    const result = await runEvent({
      ...input,
      envelope: { ...baseEnvelope, attemptedAt: futureAt, capturedAt: futureAt },
      liveRates: liveRateRows(),
    });
    assert.equal(result.accepted, false);
    assert.equal(result.statusCode, 409);
    assert.equal(result.code, 'QUOTE_EVENT_STALE');
  });
});

test('Chrome attempt lifecycle accepts CONFIRMED and keeps extension ACK compatibility', async () => {
  const input = await eventFixture();
  const envelope = {
    ...input.envelope,
    source: 'ARIHANT_CHROME_BUY_ATTEMPT',
    client: 'CHROME_EXTENSION',
    attempt: {
      ...input.envelope.attempt,
      status: 'CONFIRMED',
      orderId: 'ARH-482910',
      ledgerSource: 'ARIHANT_PENDING_DOM',
      confidence: 'HIGH',
    },
  };
  const result = await runEvent({ ...input, envelope });
  assert.equal(result.accepted, true);
  assert.equal(result.code, 'CONFIRMED_REPORTED');
  assert.equal(result.Event_Type, 'CONFIRMED');
  assert.equal(result.Outcome, 'CONFIRMED');
  assert.equal(result.Order_ID, 'ARH-482910');
  assert.equal(result.Page_Path, '/www/Orders.htm');
  assert.equal(result.Sync_Status, 'ATTEMPT_REPORTED');
});

test('signed confirmed rows share Vendor_Attempts and force trusted provenance', async () => {
  const input = await eventFixture();
  const envelope = {
    ...input.envelope,
    source: 'ARIHANT_ANDROID_PENDING_DOM',
    pagePath: '/attacker-controlled',
    trade: {
      orderId: 'ARH-482910', symbol: 'GOLD 995', side: 'BUY', quantity: '50', price: '7145',
      status: 'FILLED', confidence: 'LOW', mode: 'MARKET',
    },
  };
  delete envelope.attempt;
  const result = await runEvent({ ...input, envelope });
  assert.equal(result.accepted, true);
  assert.equal(result.code, 'CONFIRMED_REPORTED');
  assert.equal(result.Event_Type, 'CONFIRMED');
  assert.equal(result.Outcome, 'PENDING');
  assert.equal(result.Mode, 'PENDING');
  assert.equal(result.Page_Path, '/www/Orders.htm');
  assert.equal(result.Vendor_Name, 'Lovepreet Chains');
});

test('signature, exact replay, ledger sequence fallback, and vendor resolution fail closed', async (t) => {
  const input = await eventFixture();
  const recorded = await runEvent(input);

  await t.test('exact signed replay is a 409 duplicate', async () => {
    const replay = await runEvent({
      ...input,
      device: { ...input.device, Last_Sequence: 1 },
      ledger: [{ ...recorded, Event_Time_IST: '8/24/2026 11:45:00 AM' }],
    });
    assert.equal(replay.accepted, true);
    assert.equal(replay.duplicate, true);
    assert.equal(replay.code, 'EVENT_DUPLICATE');
    assert.equal(replay.statusCode, 409);
  });

  await t.test('US M/D/YYYY Sheet dates map deterministically even when day is 1 through 12', async () => {
    const localeEnvelope = {
      ...input.envelope,
      eventId: 'evt_sheet_locale_12345678',
      attemptedAt: '2026-08-11T07:53:45.000Z',
      capturedAt: '2026-08-11T07:53:45.000Z',
    };
    const localeRecorded = await runEvent({ ...input, envelope: localeEnvelope });
    assert.equal(localeRecorded.Event_Time_IST, '2026-08-11 13:23:45');
    const replay = await runEvent({
      ...input,
      device: { ...input.device, Last_Sequence: 1 },
      envelope: localeEnvelope,
      ledger: [{ ...localeRecorded, Event_Time_IST: '8/11/2026 1:23:45 PM' }],
    });
    assert.equal(replay.accepted, true);
    assert.equal(replay.duplicate, true);
    assert.equal(replay.code, 'EVENT_DUPLICATE');
  });

  await t.test('same Event_ID with different stored data conflicts', async () => {
    const conflict = await runEvent({
      ...input,
      device: { ...input.device, Last_Sequence: 1 },
      ledger: [{ ...recorded, Product: 'SILVER 999' }],
    });
    assert.equal(conflict.accepted, false);
    assert.equal(conflict.code, 'EVENT_ID_CONFLICT');
  });

  await t.test('ledger sequence blocks replay even if binding update lagged', async () => {
    const nextEnvelope = { ...input.envelope, eventId: 'evt_sequence_reuse_12345678' };
    const reused = await runEvent({ ...input, envelope: nextEnvelope, ledger: [recorded] });
    assert.equal(reused.accepted, false);
    assert.equal(reused.code, 'SEQUENCE_CONFLICT');
    assert.equal(reused.lastSequence, 1);
  });

  await t.test('missing or ambiguous active vendor is rejected', async () => {
    const missing = await runEvent({ ...input, vendors: [] });
    assert.equal(missing.accepted, false);
    assert.equal(missing.code, 'VENDOR_STATE_INVALID');
  });

  await t.test('legacy vendorCode may be blank or the bound vendor ID only', async () => {
    const mismatched = await runEvent({
      ...input,
      envelope: { ...input.envelope, vendorCode: 'another_vendor' },
    });
    assert.equal(mismatched.accepted, false);
    assert.equal(mismatched.code, 'IDENTITY_MISMATCH');
  });

  await t.test('invalid signature is rejected', async () => {
    const otherKeys = await webcrypto.subtle.generateKey(
      { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'],
    );
    const invalid = await runEvent({ ...input, privateKey: otherKeys.privateKey });
    assert.equal(invalid.accepted, false);
    assert.equal(invalid.code, 'SIGNATURE_INVALID');
  });
});
