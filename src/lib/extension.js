import { DEFAULT_COLLECTOR_CONFIG } from '../core/collector-config.js';

const hasExtensionRuntime = typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
const previewParams = new URLSearchParams(globalThis.location?.search ?? '');
const PREVIEW_ARIHANT_URL = 'https://www.arihantspot.in/LiveRates.html';
const PREVIEW_TRADES_URL = 'https://www.arihantspot.in/www/Trades.htm';

let previewState = {
  authenticated: previewParams.has('dashboard'),
  previewMode: true,
  sessionExpired: false,
  vendor: previewParams.has('dashboard')
    ? { id: 'vendor_demo', code: 'SB-024', name: 'Rajesh Soni', mobileMasked: '******6032' }
    : null,
  trackingEnabled: true,
  pendingCount: 0,
  connectionState: 'connected',
  setupReady: true,
  lastSyncAt: new Date().toISOString(),
  recentOrders: previewParams.has('dashboard') ? [
    {
      attemptId: 'att_demo_1', eventId: 'evt_demo_1', orderId: 'DEMO-482910', symbol: 'DEMO GOLD 995', quantity: '50',
      price: '7145', total: '357250', mode: 'MARKET', confidence: 'HIGH', outcome: 'CONFIRMED', status: 'DEMO',
      capturedAt: new Date().toISOString(),
    },
    {
      attemptId: 'att_demo_2', eventId: 'evt_demo_2', symbol: 'DEMO SILVER 999', quantity: '100',
      price: '92.75', total: '9275', mode: 'PENDING', outcome: 'ERROR', status: 'DEMO', detail: 'Preview error',
      capturedAt: new Date(Date.now() - 3_600_000).toISOString(),
    },
  ] : [],
};

const previewVendors = [
  { id: 'vendor_preview', code: 'SB-024', name: 'Rajesh Soni' },
  { id: 'vendor_lovepreet', code: 'SB-001', name: 'Lovepreet Chains' },
];

export function isPreviewMode() {
  return !hasExtensionRuntime;
}

function send(message) {
  if (!hasExtensionRuntime) return previewMessage(message);
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!response?.ok) {
        const error = new Error(response?.error || 'Extension request failed.');
        error.code = String(response?.code || '');
        error.approvalCode = String(response?.approvalCode || '');
        reject(error);
        return;
      }
      resolve(response.data);
    });
  });
}

async function previewMessage(message) {
  if (message.type === 'OPEN_ARIHANT' || message.type === 'OPEN_TRADES') {
    const url = message.type === 'OPEN_TRADES' ? PREVIEW_TRADES_URL : PREVIEW_ARIHANT_URL;
    globalThis.open(url, '_blank', 'noopener,noreferrer');
    return { ok: true };
  }

  await new Promise((resolve) => setTimeout(resolve, 280));
  if (message.type === 'LIST_VENDORS') return { vendors: structuredClone(previewVendors) };
  if (message.type === 'PAIR_VENDOR') {
    const vendor = previewVendors.find((entry) => entry.id === message.vendorId);
    if (!vendor) throw new Error('Select an active vendor.');
    previewState = {
      ...previewState,
      authenticated: true,
      vendor,
      connectionState: 'connected',
    };
  }
  if (message.type === 'UNPAIR_VENDOR') previewState = { ...previewState, authenticated: false, vendor: null };
  if (message.type === 'TOGGLE_TRACKING') previewState = { ...previewState, trackingEnabled: Boolean(message.enabled) };
  if (message.type === 'GET_CONFIG') {
    return {
      ok: true,
      config: {
        authEndpoint: DEFAULT_COLLECTOR_CONFIG.authEndpoint,
        eventEndpoint: DEFAULT_COLLECTOR_CONFIG.eventEndpoint,
      },
    };
  }
  if (message.type === 'SAVE_CONFIG') return { ok: true, config: message, status: 'PREVIEW_ONLY', previewOnly: true };
  if (message.type === 'TEST_CONNECTION') return { ok: true, state: previewState, status: 'PREVIEW_ONLY', previewOnly: true };
  return structuredClone(previewState);
}

export const extensionApi = {
  getState: () => send({ type: 'GET_STATE' }),
  listVendors: () => send({ type: 'LIST_VENDORS' }),
  pairVendor: (vendorId) => send({ type: 'PAIR_VENDOR', vendorId }),
  unpairVendor: () => send({ type: 'UNPAIR_VENDOR' }),
  setTracking: (enabled) => send({ type: 'TOGGLE_TRACKING', enabled }),
  syncNow: () => send({ type: 'SYNC_NOW' }),
  openArihant: () => send({ type: 'OPEN_ARIHANT' }),
  openTrades: () => send({ type: 'OPEN_TRADES' }),
  getConfig: () => send({ type: 'GET_CONFIG' }),
  saveConfig: (config) => send({ type: 'SAVE_CONFIG', ...config }),
  testConnection: () => send({ type: 'TEST_CONNECTION' }),
  openOptions: () => {
    if (hasExtensionRuntime) chrome.runtime.openOptionsPage();
    else window.open('/options.html', '_blank', 'noopener,noreferrer');
  },
};
