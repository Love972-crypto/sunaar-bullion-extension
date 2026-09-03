import { decimalString, intentMatchesCandidate } from '../core/order-parser.js';
import { createAsyncMutex } from '../core/async-mutex.js';
import { buildAttemptEnvelope } from '../core/attempt-protocol.js';
import { classifyCollectorResponse } from '../core/delivery-protocol.js';
import {
  inspectPersistedSession,
  reconcileDeviceSequence,
  requirePendingVendor,
  sameVendorIdentity,
} from '../core/session-policy.js';
import {
  EXTENSION_VERSION,
  randomId,
  safeSheetText,
  sanitizeCandidate,
} from '../core/protocol.js';
import { findVendorById, sanitizeVendor, sanitizeVendorDirectory } from '../core/vendor-directory.js';
import { getDeviceIdentity, signEnvelope } from './device-identity.js';
import { ARIHANT_NAV_READY, createNavigationRetryController } from './navigation-retry.js';
import {
  ARIHANT_BUY_PATH,
  expectedLedgerForMode,
  intentCanUseLedger,
  isNewestLedgerCandidate,
  ledgerSourceForPath,
} from '../core/verification-policy.js';
import {
  COLLECTOR_ORIGIN,
  DEFAULT_COLLECTOR_CONFIG,
  isApprovedAuthEndpoint,
  isApprovedEventEndpoint,
  migrateCollectorConfig,
} from '../core/collector-config.js';

const DEFAULT_CONFIG = DEFAULT_COLLECTOR_CONFIG;
const ALARM_NAME = 'sunaar-sync-outbox';
const SESSION_KEY = 'sunaarSession';
const CONFIG_KEY = 'sunaarConfig';
const OUTBOX_KEY = 'sunaarOutbox';
const RECENT_KEY = 'sunaarRecentOrders';
const INTENT_KEY = 'sunaarPurchaseIntents';
const TRACKING_KEY = 'sunaarTrackingEnabled';
const SEQUENCE_KEY = 'sunaarDeviceSequence';
const VERIFICATION_KEY = 'sunaarVerificationState';
const VERIFICATION_WINDOW_MS = 3 * 60 * 1000;
const AUTH_CLIENT = 'CHROME_EXTENSION';
const withOutboxLock = createAsyncMutex();
const arihantNavigation = createNavigationRetryController({ tabs: chrome.tabs });
const SECURE_STORAGE_MESSAGE = 'Saved device pairing is invalid. Tracking is blocked; contact company admin before continuing.';

function getStorage(keys) {
  return chrome.storage.local.get(keys);
}

function setStorage(values) {
  return chrome.storage.local.set(values);
}

function extensionError(message, code = '', details = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, details);
  return error;
}

function isActiveSession(session) {
  return inspectPersistedSession(session).state === 'ACTIVE';
}

function isTrustedExtensionPage(sender) {
  return sender?.id === chrome.runtime.id &&
    String(sender?.url ?? '').startsWith(chrome.runtime.getURL(''));
}

function isArihantContentScript(sender) {
  if (sender?.id !== chrome.runtime.id || !Number.isInteger(sender?.tab?.id)) return false;
  try {
    const url = new URL(sender.url);
    return ['www.arihantspot.in', 'arihantspot.in'].includes(url.hostname) &&
      ['/www/BuySell.htm', '/www/Trades.htm', '/www/Orders.htm']
        .some((pathname) => url.pathname.toLowerCase() === pathname.toLowerCase());
  } catch {
    return false;
  }
}

function getArihantPageContext(sender, rawReferrerPath = '') {
  try {
    const url = new URL(sender?.url);
    const referrerPath = String(rawReferrerPath).toLowerCase() === ARIHANT_BUY_PATH.toLowerCase()
      ? ARIHANT_BUY_PATH
      : '';
    return {
      tabId: sender?.tab?.id,
      pathname: url.pathname,
      source: ledgerSourceForPath(url.pathname),
      referrerPath,
    };
  } catch {
    return { tabId: null, pathname: '', source: '', referrerPath: '' };
  }
}

function isArihantNavigationScript(sender) {
  if (sender?.id !== chrome.runtime.id || !Number.isInteger(sender?.tab?.id)) return false;
  try {
    const url = new URL(sender.url);
    return ['www.arihantspot.in', 'arihantspot.in'].includes(url.hostname) &&
      url.pathname.toLowerCase() === '/liverates.html';
  } catch {
    return false;
  }
}

async function initialize() {
  try {
    await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  } catch {
    // Older Chromium builds may not expose setAccessLevel; exact host permissions still apply.
  }

  const stored = await getStorage([CONFIG_KEY, OUTBOX_KEY, RECENT_KEY, INTENT_KEY, TRACKING_KEY, SEQUENCE_KEY]);
  const defaults = {};
  const configMigration = migrateCollectorConfig(stored[CONFIG_KEY]);
  if (!stored[CONFIG_KEY] || configMigration.migrated) defaults[CONFIG_KEY] = configMigration.config;
  if (!Array.isArray(stored[OUTBOX_KEY])) defaults[OUTBOX_KEY] = [];
  if (!Array.isArray(stored[RECENT_KEY])) defaults[RECENT_KEY] = [];
  if (!Array.isArray(stored[INTENT_KEY])) defaults[INTENT_KEY] = [];
  if (typeof stored[TRACKING_KEY] !== 'boolean') defaults[TRACKING_KEY] = true;
  if (!Number.isInteger(stored[SEQUENCE_KEY])) defaults[SEQUENCE_KEY] = 0;
  if (Object.keys(defaults).length) await setStorage(defaults);
  await getDeviceIdentity();
  await chrome.alarms.create(ALARM_NAME, { periodInMinutes: 1 });
}

async function postJson(url, body, token = '') {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
      credentials: 'omit',
      cache: 'no-store',
    });
    const text = await response.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text.slice(0, 240) }; }
    return { ok: response.ok, status: response.status, data };
  } finally {
    clearTimeout(timeout);
  }
}

async function nextSequenceLocked() {
  const stored = await getStorage(SEQUENCE_KEY);
  const sequence = Number(stored[SEQUENCE_KEY] ?? 0) + 1;
  await setStorage({ [SEQUENCE_KEY]: sequence });
  return sequence;
}

async function publicState() {
  const stored = await getStorage([
    SESSION_KEY,
    CONFIG_KEY,
    OUTBOX_KEY,
    RECENT_KEY,
    TRACKING_KEY,
    VERIFICATION_KEY,
    'sunaarConnectionState',
    'sunaarLastSyncAt',
  ]);
  const session = stored[SESSION_KEY];
  const sessionHealth = inspectPersistedSession(session);
  return {
    authenticated: sessionHealth.state === 'ACTIVE',
    sessionExpired: sessionHealth.state === 'EXPIRED',
    secureStorageError: sessionHealth.state === 'CORRUPT' ? SECURE_STORAGE_MESSAGE : '',
    vendor: sessionHealth.state === 'CORRUPT' ? null : session?.vendor ?? null,
    expiresAt: sessionHealth.expiresAt ?? null,
    trackingEnabled: stored[TRACKING_KEY] !== false,
    pendingCount: Array.isArray(stored[OUTBOX_KEY]) ? stored[OUTBOX_KEY].length : 0,
    recentOrders: Array.isArray(stored[RECENT_KEY]) ? stored[RECENT_KEY].slice(0, 50) : [],
    verificationState: Number(stored[VERIFICATION_KEY]?.expiresAt || 0) > Date.now()
      ? stored[VERIFICATION_KEY]
      : null,
    previewMode: false,
    connectionState: stored.sunaarConnectionState ?? 'idle',
    lastSyncAt: stored.sunaarLastSyncAt ?? null,
    setupReady: isApprovedAuthEndpoint(stored[CONFIG_KEY]?.authEndpoint) &&
      isApprovedEventEndpoint(stored[CONFIG_KEY]?.eventEndpoint),
  };
}

async function fetchVendorDirectory(config) {
  if (!isApprovedAuthEndpoint(config.authEndpoint)) throw new Error('Extension setup is incomplete.');
  const result = await postJson(config.authEndpoint, {
    kind: 'LIST_VENDORS',
    client: AUTH_CLIENT,
    extensionVersion: EXTENSION_VERSION,
  });
  const vendors = sanitizeVendorDirectory(result.data?.vendors);
  if (!result.ok) throw new Error(result.data?.message || 'Vendor list could not be loaded.');
  if (!vendors.length) throw new Error('No active vendors are available. Contact company admin.');
  return vendors;
}

async function listVendors() {
  const stored = await getStorage(CONFIG_KEY);
  const config = { ...DEFAULT_CONFIG, ...(stored[CONFIG_KEY] ?? {}) };
  return { vendors: await fetchVendorDirectory(config) };
}

async function pairVendorLocked(payload) {
  const vendorId = safeSheetText(payload?.vendorId, 80);
  if (!vendorId) throw new Error('Select a vendor.');

  const stored = await getStorage([CONFIG_KEY, SESSION_KEY, OUTBOX_KEY, SEQUENCE_KEY]);
  const currentSession = stored[SESSION_KEY];
  if (inspectPersistedSession(currentSession).state === 'CORRUPT') {
    throw extensionError(SECURE_STORAGE_MESSAGE, 'SECURE_STORAGE_CORRUPT');
  }
  const pendingOutbox = Array.isArray(stored[OUTBOX_KEY]) ? stored[OUTBOX_KEY] : [];

  const config = { ...DEFAULT_CONFIG, ...(stored[CONFIG_KEY] ?? {}) };
  const selectedVendor = findVendorById(await fetchVendorDirectory(config), vendorId);
  if (!selectedVendor) throw new Error('The selected vendor is no longer active. Refresh and choose again.');
  const pendingVendor = requirePendingVendor(pendingOutbox, selectedVendor);

  const identity = await getDeviceIdentity();
  const result = await postJson(config.authEndpoint, {
    kind: 'PAIR_DEVICE',
    vendorId: selectedVendor.id,
    deviceId: identity.deviceId,
    publicKeyJwk: identity.publicKeyJwk,
    client: AUTH_CLIENT,
    extensionVersion: EXTENSION_VERSION,
  });
  const responseCode = safeSheetText(result.data?.code, 60);
  if (!result.ok && responseCode === 'DEVICE_NOT_APPROVED') {
    throw extensionError(
      `Admin approval required. Give this device code to Goldybike admin: ${identity.deviceId}`,
      'DEVICE_NOT_APPROVED',
      { approvalCode: identity.deviceId },
    );
  }
  const pairedVendor = sanitizeVendor(result.data?.vendor);
  if (!result.ok || !result.data?.token || !pairedVendor || pairedVendor.id !== selectedVendor.id) {
    throw new Error(result.data?.message || 'This device could not be paired with the selected vendor.');
  }
  const expiresAtMs = Date.parse(result.data.expiresAt ?? result.data.expires_at ?? '');
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
    throw extensionError('Collector returned an invalid device-session expiry. Pairing was not saved.', 'SESSION_EXPIRY_INVALID');
  }

  const session = {
    token: String(result.data.token),
    vendor: {
      id: pairedVendor.id,
      code: '',
      name: pairedVendor.name || selectedVendor.name,
      mobileMasked: safeSheetText(result.data.vendor.mobileMasked, 30),
    },
    expiresAt: new Date(expiresAtMs).toISOString(),
    pairedAt: new Date().toISOString(),
    expired: false,
  };
  const reconciledSequence = reconcileDeviceSequence(stored[SEQUENCE_KEY], result.data.lastSequence);
  if (pendingOutbox.length && !sameVendorIdentity(pendingVendor, session.vendor)) {
    throw new Error('Collector returned a different vendor while records are pending. Nothing was changed.');
  }

  const switchingVendor = Boolean(currentSession?.vendor && !sameVendorIdentity(currentSession.vendor, session.vendor));
  const updates = {
    [SESSION_KEY]: session,
    [TRACKING_KEY]: true,
    [SEQUENCE_KEY]: reconciledSequence,
    sunaarConnectionState: 'connected',
  };
  if (switchingVendor) {
    updates[RECENT_KEY] = [];
    updates[INTENT_KEY] = [];
    updates[VERIFICATION_KEY] = null;
  }
  await setStorage(updates);
  if (pendingOutbox.length) await flushOutboxLocked();
  return publicState();
}

function pairVendor(payload) {
  return withOutboxLock(() => pairVendorLocked(payload));
}

async function saveConfig(payload) {
  const authEndpoint = String(payload?.authEndpoint ?? '').trim();
  const eventEndpoint = String(payload?.eventEndpoint ?? '').trim();
  if (!isApprovedAuthEndpoint(authEndpoint) || !isApprovedEventEndpoint(eventEndpoint)) {
    throw new Error(`Webhook URLs must use the approved ${COLLECTOR_ORIGIN} endpoints.`);
  }
  const config = {
    authEndpoint,
    eventEndpoint,
    arihantUrl: DEFAULT_CONFIG.arihantUrl,
    tradesUrl: DEFAULT_CONFIG.tradesUrl,
  };
  await setStorage({ [CONFIG_KEY]: config });
  return { ok: true, config };
}

async function addPurchaseIntentLocked(rawIntent, sender) {
  const quantity = decimalString(rawIntent?.quantity);
  const clientNonce = safeSheetText(rawIntent?.clientNonce, 80);
  const originTabId = sender?.tab?.id;
  if (!clientNonce || !Number.isInteger(originTabId)) return { accepted: false };
  const now = Date.now();
  const stored = await getStorage([SESSION_KEY, TRACKING_KEY, INTENT_KEY, OUTBOX_KEY, RECENT_KEY]);
  const session = stored[SESSION_KEY];
  if (!isActiveSession(session) || !session?.vendor?.id || stored[TRACKING_KEY] === false) {
    return { accepted: false };
  }
  const mode = rawIntent?.mode === 'PENDING' ? 'PENDING' : 'MARKET';
  const expectedLedger = expectedLedgerForMode(mode);
  const intent = {
    id: randomId('intent'),
    attemptId: randomId('att'),
    clientNonce,
    mode,
    vendorId: session.vendor.id,
    originTabId,
    expectedSource: expectedLedger.source,
    expectedPath: expectedLedger.path,
    symbol: safeSheetText(rawIntent?.symbol, 80),
    scripCode: safeSheetText(rawIntent?.scripCode, 40),
    quantity,
    quotedPrice: decimalString(rawIntent?.quotedPrice),
    attemptedAt: new Date(now).toISOString(),
    expiresAt: now + VERIFICATION_WINDOW_MS,
  };
  const current = Array.isArray(stored[INTENT_KEY]) ? stored[INTENT_KEY] : [];
  const intents = [
    intent,
    ...current.filter((item) => Number(item.expiresAt) > now && item.originTabId !== originTabId),
  ].slice(0, 20);
  const item = await createAttemptEvent(intent, session, 'ATTEMPTED');
  const outbox = Array.isArray(stored[OUTBOX_KEY]) ? stored[OUTBOX_KEY] : [];
  const recent = Array.isArray(stored[RECENT_KEY]) ? stored[RECENT_KEY] : [];
  outbox.push(item);
  recent.unshift({
    attemptId: intent.attemptId,
    eventId: item.envelope.eventId,
    symbol: intent.symbol,
    quantity: intent.quantity,
    price: intent.quotedPrice,
    total: String(Number(intent.quantity || 0) * Number(intent.quotedPrice || 0)),
    mode: intent.mode,
    status: 'PENDING_SYNC',
    outcome: 'ATTEMPTED',
    capturedAt: item.envelope.capturedAt,
  });
  await setStorage({
    [INTENT_KEY]: intents,
    [OUTBOX_KEY]: outbox.slice(-200),
    [RECENT_KEY]: recent.slice(0, 50),
    [VERIFICATION_KEY]: {
      status: 'WAITING_CONFIRMATION',
      intentId: intent.id,
      mode,
      attemptedAt: intent.attemptedAt,
      expiresAt: intent.expiresAt,
    },
  });
  await flushOutboxLocked();
  return { accepted: true, intentId: intent.id, attemptId: intent.attemptId };
}

function addPurchaseIntent(rawIntent, sender) {
  return withOutboxLock(() => addPurchaseIntentLocked(rawIntent, sender));
}

async function markPurchaseResultLocked(rawClientNonce, rawStatus, rawErrorMessage, sender) {
  const clientNonce = safeSheetText(rawClientNonce, 80);
  const originTabId = sender?.tab?.id;
  const status = rawStatus === 'CONFIRMED' ? 'CONFIRMED' : rawStatus === 'ERROR' ? 'ERROR' : '';
  if (!clientNonce || !status || !Number.isInteger(originTabId)) return { accepted: false };

  const stored = await getStorage([SESSION_KEY, TRACKING_KEY, INTENT_KEY, OUTBOX_KEY, RECENT_KEY, VERIFICATION_KEY]);
  const session = stored[SESSION_KEY];
  if (!isActiveSession(session) || !session?.vendor?.id || stored[TRACKING_KEY] === false) {
    return { accepted: false };
  }

  const now = Date.now();
  const current = (Array.isArray(stored[INTENT_KEY]) ? stored[INTENT_KEY] : [])
    .filter((intent) => Number(intent.expiresAt) > now);
  const matched = current.find((intent) => intent.originTabId === originTabId &&
    intent.vendorId === session.vendor.id && intent.clientNonce === clientNonce);
  if (!matched) return { accepted: false };

  if (status === 'CONFIRMED') {
    const intents = current.map((intent) => intent.id === matched.id
      ? { ...intent, successConfirmedAt: new Date(now).toISOString() }
      : intent);
    await setStorage({ [INTENT_KEY]: intents });
    return { accepted: true, intentId: matched.id, attemptId: matched.attemptId, status };
  }

  const errorMessage = safeSheetText(rawErrorMessage, 180) || 'Arihant did not accept the BUY.';
  const item = await createAttemptEvent(matched, session, 'ERROR', errorMessage);
  const outbox = Array.isArray(stored[OUTBOX_KEY]) ? stored[OUTBOX_KEY] : [];
  const recent = Array.isArray(stored[RECENT_KEY]) ? stored[RECENT_KEY] : [];
  outbox.push(item);
  const updatedRecent = recent.map((entry) => entry.attemptId === matched.attemptId
    ? {
        ...entry,
        eventId: item.envelope.eventId,
        status: 'PENDING_SYNC',
        outcome: 'ERROR',
        detail: errorMessage,
        capturedAt: item.envelope.capturedAt,
      }
    : entry);
  await setStorage({
    [INTENT_KEY]: current.filter((intent) => intent.id !== matched.id),
    [OUTBOX_KEY]: outbox.slice(-200),
    [RECENT_KEY]: updatedRecent.slice(0, 50),
    [VERIFICATION_KEY]: {
      status: 'ERROR',
      intentId: matched.id,
      attemptId: matched.attemptId,
      mode: matched.mode,
      attemptedAt: matched.attemptedAt,
      errorMessage,
      expiresAt: now + VERIFICATION_WINDOW_MS,
    },
  });
  await flushOutboxLocked();
  return { accepted: true, intentId: matched.id, attemptId: matched.attemptId, status };
}

function markPurchaseResult(rawClientNonce, status, errorMessage, sender) {
  return withOutboxLock(() => markPurchaseResultLocked(rawClientNonce, status, errorMessage, sender));
}

async function createAttemptEvent(intent, session, status, errorMessage = '', candidate = null) {
  const identity = await getDeviceIdentity();
  const sequence = await nextSequenceLocked();
  const envelope = buildAttemptEnvelope({
    vendor: session.vendor,
    deviceId: identity.deviceId,
    sequence,
    eventId: randomId('evt'),
    intent,
    status,
    errorMessage,
    candidate,
  });
  const { signature } = await signEnvelope(envelope);
  return { envelope, signature, state: 'PENDING_SYNC', attemptCount: 0, nextAttemptAt: Date.now() };
}

async function queueCandidateEventsLocked(rawCandidates, pageContext) {
  const stored = await getStorage([SESSION_KEY, INTENT_KEY, OUTBOX_KEY, RECENT_KEY, TRACKING_KEY, VERIFICATION_KEY]);
  const session = stored[SESSION_KEY];
  if (!isActiveSession(session) || stored[TRACKING_KEY] === false) return { queued: 0 };

  const now = Date.now();
  const allIntents = (Array.isArray(stored[INTENT_KEY]) ? stored[INTENT_KEY] : [])
    .filter((intent) => Number(intent.expiresAt) > now);
  const intents = allIntents
    .filter((intent) => intent.vendorId === session.vendor?.id && intentCanUseLedger(intent, pageContext, now))
    .sort((a, b) => String(b.attemptedAt).localeCompare(String(a.attemptedAt)));
  const outbox = Array.isArray(stored[OUTBOX_KEY]) ? stored[OUTBOX_KEY] : [];
  const recent = Array.isArray(stored[RECENT_KEY]) ? stored[RECENT_KEY] : [];
  const usedIntentIds = new Set();
  const handledFingerprints = [];
  let queued = 0;

  for (const rawCandidate of Array.from(rawCandidates ?? []).slice(0, 60)) {
    const candidate = sanitizeCandidate(rawCandidate);
    // Arihant redirects only after its success response; accept only the newest ledger row.
    if (!candidate || candidate.source !== pageContext?.source || !isNewestLedgerCandidate(candidate)) continue;
    const intent = intents.find((item) => !usedIntentIds.has(item.id) && intentMatchesCandidate(item, candidate, now));
    if (!intent) continue;

    const item = await createAttemptEvent(intent, session, 'CONFIRMED', '', candidate);
    handledFingerprints.push(candidate.rowFingerprint);
    if (outbox.some((queuedItem) => queuedItem.envelope.attempt?.attemptId === intent.attemptId &&
        queuedItem.envelope.attempt?.status === 'CONFIRMED')) {
      usedIntentIds.add(intent.id);
      continue;
    }

    usedIntentIds.add(intent.id);
    outbox.push(item);
    const recentIndex = recent.findIndex((entry) => entry.attemptId === intent.attemptId);
    const confirmedActivity = {
      ...(recentIndex >= 0 ? recent[recentIndex] : {}),
      attemptId: intent.attemptId,
      eventId: item.envelope.eventId,
      orderId: candidate.orderId,
      symbol: candidate.symbol,
      quantity: candidate.quantity,
      price: candidate.price,
      total: String(Number(candidate.quantity) * Number(candidate.price)),
      mode: intent.mode,
      confidence: candidate.confidence,
      status: 'PENDING_SYNC',
      outcome: 'CONFIRMED',
      capturedAt: candidate.observedAt,
    };
    if (recentIndex >= 0) recent.splice(recentIndex, 1);
    recent.unshift(confirmedActivity);
    queued += 1;
  }

  const updates = {
    [INTENT_KEY]: allIntents.filter((intent) => !usedIntentIds.has(intent.id)),
    [OUTBOX_KEY]: outbox.slice(-200),
    [RECENT_KEY]: recent.slice(0, 50),
  };
  const confirmedIntent = intents.find((intent) => usedIntentIds.has(intent.id));
  if (confirmedIntent && stored[VERIFICATION_KEY]?.intentId === confirmedIntent.id) {
    updates[VERIFICATION_KEY] = {
      status: 'CONFIRMED',
      intentId: confirmedIntent.id,
      attemptId: confirmedIntent.attemptId,
      mode: confirmedIntent.mode,
      attemptedAt: confirmedIntent.attemptedAt,
      confirmedAt: new Date().toISOString(),
      expiresAt: now + VERIFICATION_WINDOW_MS,
    };
  }
  await setStorage(updates);
  if (queued) await flushOutboxLocked();
  return { queued, handledFingerprints };
}

function queueCandidateEvents(rawCandidates, pageContext) {
  return withOutboxLock(() => queueCandidateEventsLocked(rawCandidates, pageContext));
}

async function updateActivity(item, status, detail = '') {
  const eventId = item?.envelope?.eventId;
  const attemptId = item?.envelope?.attempt?.attemptId;
  const outcome = item?.envelope?.attempt?.status;
  const displayStatus = status === 'ATTEMPT_REPORTED' || status === 'DUPLICATE' ? outcome : status;
  const stored = await getStorage(RECENT_KEY);
  const recent = Array.isArray(stored[RECENT_KEY]) ? stored[RECENT_KEY] : [];
  const updated = recent.map((order) => (attemptId && order.attemptId === attemptId) || order.eventId === eventId
    ? {
        ...order,
        eventId,
        status: displayStatus,
        outcome: outcome || order.outcome,
        syncStatus: status,
        detail: safeSheetText(detail, 180),
        updatedAt: new Date().toISOString(),
      }
    : order);
  await setStorage({ [RECENT_KEY]: updated });
}

function scheduleRetry(item, detail) {
  const attempts = Number(item.attemptCount || 0) + 1;
  return {
    ...item,
    attemptCount: attempts,
    nextAttemptAt: Date.now() + Math.min(30 * 60_000, (2 ** attempts) * 15_000 + Math.random() * 5_000),
    lastError: safeSheetText(detail, 180),
  };
}

async function flushOutboxLocked() {
    const stored = await getStorage([OUTBOX_KEY, SESSION_KEY, CONFIG_KEY]);
    const session = stored[SESSION_KEY];
    const config = { ...DEFAULT_CONFIG, ...(stored[CONFIG_KEY] ?? {}) };
    let outbox = Array.isArray(stored[OUTBOX_KEY]) ? stored[OUTBOX_KEY] : [];
    if (!isActiveSession(session) || !isApprovedEventEndpoint(config.eventEndpoint)) {
      return { sent: 0, pending: outbox.length };
    }

    let sent = 0;
    const keep = [];
    const ordered = [...outbox].sort((left, right) => {
      const leftSequence = Number(left?.envelope?.sequence);
      const rightSequence = Number(right?.envelope?.sequence);
      if (Number.isFinite(leftSequence) && Number.isFinite(rightSequence) && leftSequence !== rightSequence) {
        return leftSequence - rightSequence;
      }
      return String(left?.envelope?.eventId ?? '').localeCompare(String(right?.envelope?.eventId ?? ''));
    });

    // Device sequences are monotonic on the collector, so a failed earlier item must
    // block later items. Otherwise a later sequence could make the earlier BUY look
    // like a replay and the extension would incorrectly discard it as a duplicate.
    for (let index = 0; index < ordered.length; index += 1) {
      const item = ordered[index];
      const remaining = ordered.slice(index + 1);
      if (Number(item.nextAttemptAt || 0) > Date.now()) {
        keep.push(item, ...remaining);
        break;
      }
      try {
        const response = await postJson(config.eventEndpoint, {
          ...item.envelope,
          signature: item.signature,
        }, session.token);
        const protocolResult = classifyCollectorResponse(response, item);
        if (protocolResult?.action === 'ACK') {
          await updateActivity(item, protocolResult.status, protocolResult.detail);
          sent += 1;
          continue;
        }
        if (protocolResult?.action === 'RETRY' || protocolResult?.action === 'SEQUENCE_CONFLICT') {
          await updateActivity(item, protocolResult.status, protocolResult.detail);
          keep.push(scheduleRetry(item, protocolResult.detail), ...remaining);
          break;
        }
        if ([401, 403].includes(response.status)) {
          await setStorage({
            [SESSION_KEY]: { ...session, expired: true },
            sunaarConnectionState: 'expired',
          });
          keep.push(item, ...remaining);
          break;
        }
        if ([400, 404, 422].includes(response.status)) {
          await updateActivity(
            item,
            'REJECTED',
            response.data?.message || 'Collector rejected the event',
          );
          continue;
        }
        keep.push(scheduleRetry(item, response.data?.message || `HTTP ${response.status}`), ...remaining);
        break;
      } catch (error) {
        keep.push(scheduleRetry(item, error?.message || 'Network error'), ...remaining);
        break;
      }
    }
    await setStorage({
      [OUTBOX_KEY]: keep,
      sunaarConnectionState: keep.length ? 'attention' : 'connected',
      sunaarLastSyncAt: new Date().toISOString(),
    });
    return { sent, pending: keep.length };
}

function flushOutbox() {
  return withOutboxLock(flushOutboxLocked);
}

async function logoutLocked() {
  const result = await flushOutboxLocked();
  if (Number(result?.pending || 0) > 0) {
    throw new Error('Pending records must sync before changing vendor. If the session expired, select the same vendor first.');
  }
  await chrome.storage.local.remove(SESSION_KEY);
  await setStorage({
    [OUTBOX_KEY]: [],
    [RECENT_KEY]: [],
    [INTENT_KEY]: [],
    [VERIFICATION_KEY]: null,
    sunaarConnectionState: 'idle',
  });
  return publicState();
}

function logout() {
  return withOutboxLock(logoutLocked);
}

async function setTrackingLocked(enabled) {
  await setStorage({
    [TRACKING_KEY]: enabled,
    ...(!enabled ? { [INTENT_KEY]: [], [VERIFICATION_KEY]: null } : {}),
  });
  return publicState();
}

function setTracking(enabled) {
  return withOutboxLock(() => setTrackingLocked(Boolean(enabled)));
}

async function handleMessage(message, sender) {
  const type = String(message?.type ?? '');
  const contentTypes = new Set(['CONTENT_READY', 'PURCHASE_INTENT', 'PURCHASE_RESULT', 'ORDER_CANDIDATES']);
  if (contentTypes.has(type) && !isArihantContentScript(sender)) throw new Error('Untrusted page message.');
  if (type === ARIHANT_NAV_READY && !isArihantNavigationScript(sender)) throw new Error('Untrusted navigation message.');
  if (!contentTypes.has(type) && type !== ARIHANT_NAV_READY && !isTrustedExtensionPage(sender)) throw new Error('Untrusted extension message.');

  if (type === ARIHANT_NAV_READY) return { accepted: arihantNavigation.markReady(sender.tab.id) };
  if (type === 'CONTENT_READY') {
    const pageContext = getArihantPageContext(sender, message.referrerPath);
    const stored = await getStorage([SESSION_KEY, TRACKING_KEY, INTENT_KEY]);
    const globallyAllowed = isActiveSession(stored[SESSION_KEY]) && stored[TRACKING_KEY] !== false;
    if (!globallyAllowed) return { trackingAllowed: false };
    if (pageContext.pathname.toLowerCase() === ARIHANT_BUY_PATH.toLowerCase()) {
      return { trackingAllowed: true };
    }
    const now = Date.now();
    const intents = Array.isArray(stored[INTENT_KEY]) ? stored[INTENT_KEY] : [];
    return {
      trackingAllowed: intents.some((intent) =>
        intent.vendorId === stored[SESSION_KEY]?.vendor?.id && intentCanUseLedger(intent, pageContext, now)),
    };
  }
  if (type === 'PURCHASE_INTENT') {
    const pageContext = getArihantPageContext(sender);
    if (pageContext.pathname.toLowerCase() !== ARIHANT_BUY_PATH.toLowerCase()) throw new Error('Purchase intent must come from BuySell.');
    return addPurchaseIntent(message.intent, sender);
  }
  if (type === 'PURCHASE_RESULT') {
    const pageContext = getArihantPageContext(sender);
    if (pageContext.pathname.toLowerCase() !== ARIHANT_BUY_PATH.toLowerCase()) throw new Error('Purchase result must come from BuySell.');
    return markPurchaseResult(message.clientNonce, message.status, message.errorMessage, sender);
  }
  if (type === 'ORDER_CANDIDATES') {
    const pageContext = getArihantPageContext(sender, message.referrerPath);
    if (!pageContext.source) throw new Error('Order candidates must come from an Arihant ledger.');
    return queueCandidateEvents(message.candidates, pageContext);
  }
  if (type === 'GET_STATE') return publicState();
  if (type === 'LIST_VENDORS') return listVendors();
  if (type === 'PAIR_VENDOR') return pairVendor(message);
  if (type === 'UNPAIR_VENDOR') return logout();
  if (type === 'TOGGLE_TRACKING') return setTracking(message.enabled);
  if (type === 'SYNC_NOW') {
    await flushOutbox();
    return publicState();
  }
  if (type === 'OPEN_ARIHANT') {
    const config = (await getStorage(CONFIG_KEY))[CONFIG_KEY] ?? DEFAULT_CONFIG;
    const navigation = await arihantNavigation.open(config.arihantUrl || DEFAULT_CONFIG.arihantUrl);
    return { ok: true, ...navigation };
  }
  if (type === 'OPEN_TRADES') {
    await chrome.tabs.create({ url: DEFAULT_CONFIG.tradesUrl });
    return { ok: true };
  }
  if (type === 'GET_CONFIG') {
    const storedConfig = (await getStorage(CONFIG_KEY))[CONFIG_KEY];
    const migration = migrateCollectorConfig(storedConfig);
    if (migration.migrated) await setStorage({ [CONFIG_KEY]: migration.config });
    return { ok: true, config: migration.config };
  }
  if (type === 'SAVE_CONFIG') return saveConfig(message);
  if (type === 'TEST_CONNECTION') {
    const directory = await listVendors();
    const state = await publicState();
    if (state.authenticated) await flushOutbox();
    return { ok: true, state: await publicState(), vendorCount: directory.vendors.length };
  }
  throw new Error('Unsupported message.');
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handleMessage(message, sender)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((error) => sendResponse({
      ok: false,
      error: error?.message || 'Unexpected extension error.',
      code: safeSheetText(error?.code, 60),
      approvalCode: safeSheetText(error?.approvalCode, 100),
    }));
  return true;
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) flushOutbox();
});
chrome.tabs.onRemoved.addListener((tabId) => arihantNavigation.cancel(tabId));
chrome.runtime.onInstalled.addListener(() => initialize());
chrome.runtime.onStartup.addListener(() => initialize().then(flushOutbox));

initialize();
