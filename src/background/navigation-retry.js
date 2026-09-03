export const ARIHANT_NAV_READY = 'ARIHANT_NAV_READY';

const ARIHANT_HOSTS = new Set(['www.arihantspot.in', 'arihantspot.in']);
const LIVE_RATES_PATH = '/LiveRates.html';

export function isAllowedArihantLiveRatesUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      ARIHANT_HOSTS.has(url.hostname) &&
      url.pathname.toLowerCase() === LIVE_RATES_PATH.toLowerCase() &&
      !url.username &&
      !url.password;
  } catch {
    return false;
  }
}

export function createNavigationRetryController({
  tabs,
  retryDelayMs = 6_000,
  maxRetries = 2,
  setTimer = (callback, delay) => setTimeout(callback, delay),
  clearTimer = (timerId) => clearTimeout(timerId),
} = {}) {
  if (!tabs?.create || !tabs?.update || !tabs?.reload) {
    throw new Error('A compatible tabs API is required.');
  }

  const pending = new Map();

  function clear(tabId) {
    const state = pending.get(tabId);
    if (!state) return false;
    if (state.timerId !== null) clearTimer(state.timerId);
    pending.delete(tabId);
    return true;
  }

  async function retry(tabId) {
    const state = pending.get(tabId);
    if (!state) return false;
    state.timerId = null;
    if (state.retries >= maxRetries) {
      clear(tabId);
      return false;
    }

    state.retries += 1;
    try {
      await tabs.reload(tabId, { bypassCache: true });
    } catch {
      clear(tabId);
      return false;
    }
    schedule(tabId);
    return true;
  }

  function schedule(tabId) {
    const state = pending.get(tabId);
    if (!state || state.timerId !== null) return;
    state.timerId = setTimer(() => retry(tabId), retryDelayMs);
  }

  async function open(url) {
    if (!isAllowedArihantLiveRatesUrl(url)) {
      throw new Error('Arihant Live Rates URL is not allowed.');
    }

    // Track the tab before navigating so a very fast document_start signal cannot be missed.
    const tab = await tabs.create({ url: 'about:blank', active: false });
    if (!Number.isInteger(tab?.id)) throw new Error('Arihant tab could not be created.');
    pending.set(tab.id, { retries: 0, timerId: null });

    try {
      await tabs.update(tab.id, { url, active: true });
    } catch (error) {
      clear(tab.id);
      throw error;
    }
    schedule(tab.id);
    return { tabId: tab.id, retrying: true };
  }

  return {
    open,
    markReady: (tabId) => clear(tabId),
    cancel: (tabId) => clear(tabId),
    isTracking: (tabId) => pending.has(tabId),
    pendingCount: () => pending.size,
  };
}
