import { cleanText, decimalString, parseArihantRow } from '../core/order-parser.js';
import { unwrapRuntimeResponse } from './runtime-message.js';
import { ARIHANT_ORDER_RESULT_EVENT } from './success-signal.js';

const path = location.pathname.toLowerCase();
const isBuyPage = path.endsWith('/buysell.htm');
const isTradesPage = path.endsWith('/trades.htm');
const isOrdersPage = path.endsWith('/orders.htm');
const source = isOrdersPage ? 'ARIHANT_PENDING_DOM' : 'ARIHANT_TRADES_DOM';
const sentFingerprints = new Set();
let trackingAllowed = false;
let tableObserver;
let activeClientNonce = '';
let scanInFlight = false;
let runtimeRetryCount = 0;
const READY_RETRY_DELAY_MS = 250;
const LEDGER_READY_ATTEMPTS = 12;
const MAX_RUNTIME_RETRIES = 3;

function send(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) resolve(null);
      else resolve(unwrapRuntimeResponse(response));
    });
  });
}

function fieldValue(selector) {
  const element = document.querySelector(selector);
  if (!element) return '';
  return cleanText('value' in element ? element.value : element.textContent, 100);
}

function referrerPath() {
  try {
    const referrer = new URL(document.referrer);
    if (referrer.protocol !== 'https:' || !['arihantspot.in', 'www.arihantspot.in'].includes(referrer.hostname)) return '';
    return referrer.pathname;
  } catch {
    return '';
  }
}

async function waitForTrackingPermission() {
  const attempts = isTradesPage || isOrdersPage ? LEDGER_READY_ATTEMPTS : 1;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const context = await send({ type: 'CONTENT_READY', referrerPath: referrerPath() });
    if (context?.trackingAllowed) return true;
    if (attempt + 1 < attempts) {
      await new Promise((resolve) => setTimeout(resolve, READY_RETRY_DELAY_MS));
    }
  }
  return false;
}

function captureIntent(mode) {
  if (!trackingAllowed) return;
  const isPending = mode === 'PENDING';
  activeClientNonce = crypto.randomUUID();
  const intent = {
    clientNonce: activeClientNonce,
    mode,
    symbol: fieldValue('.buy_sell_label') || fieldValue('#ScripCode'),
    scripCode: fieldValue('#ScripCode'),
    quantity: decimalString(fieldValue(isPending ? '#select-native-pendingorder' : '#select-native-marketorder')),
    quotedPrice: decimalString(fieldValue(isPending ? '#pendingPriceText' : '#marketAskPrice')),
    attemptedAt: new Date().toISOString(),
  };
  send({ type: 'PURCHASE_INTENT', intent });
}

function attachResultSignal() {
  globalThis.addEventListener(ARIHANT_ORDER_RESULT_EVENT, (event) => {
    if (!trackingAllowed || !activeClientNonce) return;
    const status = event?.detail?.status === 'CONFIRMED' ? 'CONFIRMED' : 'ERROR';
    send({
      type: 'PURCHASE_RESULT',
      clientNonce: activeClientNonce,
      status,
      errorMessage: status === 'ERROR' ? String(event?.detail?.message ?? '').slice(0, 180) : '',
    });
    activeClientNonce = '';
  });
}

function attachBuyButtons() {
  const marketBuy = document.querySelector('#marketBuyButton');
  const pendingBuy = document.querySelector('#pendingBuyButton');
  if (marketBuy && !marketBuy.dataset.sunaarTracked) {
    marketBuy.dataset.sunaarTracked = 'true';
    marketBuy.addEventListener('click', () => captureIntent('MARKET'), { capture: true });
  }
  if (pendingBuy && !pendingBuy.dataset.sunaarTracked) {
    pendingBuy.dataset.sunaarTracked = 'true';
    pendingBuy.addEventListener('click', () => captureIntent('PENDING'), { capture: true });
  }
}

async function scanRows() {
  if (!trackingAllowed || scanInFlight) return;
  const rows = Array.from(document.querySelectorAll('#gvData tr'));
  const candidates = [];
  const occurrenceCounts = new Map();
  let ledgerIndex = 0;
  for (const row of rows) {
    // Read only allowlisted cells. Never inspect onclick, dataset, storage, cookies or request URLs.
    const safeCellCount = isOrdersPage ? 5 : 4;
    const cells = Array.from(row.cells ?? []).slice(0, safeCellCount).map((cell) => cell.textContent);
    const parsed = parseArihantRow(cells, source);
    if (!parsed) continue;
    const currentLedgerIndex = ledgerIndex;
    ledgerIndex += 1;
    if (parsed.side !== 'BUY') continue;
    const occurrence = (occurrenceCounts.get(parsed.rowFingerprint) ?? 0) + 1;
    occurrenceCounts.set(parsed.rowFingerprint, occurrence);
    const occurrenceFingerprint = `${parsed.rowFingerprint}#${occurrence}`;
    if (sentFingerprints.has(occurrenceFingerprint)) continue;
    candidates.push({ ...parsed, rowFingerprint: occurrenceFingerprint, ledgerIndex: currentLedgerIndex });
  }
  if (!candidates.length) return;

  scanInFlight = true;
  const result = await send({
    type: 'ORDER_CANDIDATES',
    candidates,
    referrerPath: referrerPath(),
  });
  scanInFlight = false;

  if (Array.isArray(result?.handledFingerprints)) {
    for (const fingerprint of result.handledFingerprints) sentFingerprints.add(fingerprint);
    runtimeRetryCount = 0;
    return;
  }
  if (result === null && runtimeRetryCount < MAX_RUNTIME_RETRIES) {
    runtimeRetryCount += 1;
    setTimeout(scanRows, 500);
  }
}

function attachTableObserver() {
  const table = document.querySelector('#gvData');
  if (!table || tableObserver) return Boolean(table);
  tableObserver = new MutationObserver(() => {
    clearTimeout(attachTableObserver.debounce);
    attachTableObserver.debounce = setTimeout(scanRows, 250);
  });
  tableObserver.observe(table, { childList: true, subtree: true });
  scanRows();
  return true;
}

async function start() {
  trackingAllowed = await waitForTrackingPermission();
  if (!trackingAllowed) return;

  if (isBuyPage) {
    attachResultSignal();
    attachBuyButtons();
    const observer = new MutationObserver(attachBuyButtons);
    observer.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => observer.disconnect(), 60_000);
    return;
  }

  if (isTradesPage || isOrdersPage) {
    if (attachTableObserver()) return;
    const waitForTable = setInterval(() => {
      if (attachTableObserver()) clearInterval(waitForTable);
    }, 500);
    setTimeout(() => clearInterval(waitForTable), 60_000);
  }
}

start();
