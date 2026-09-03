// This exact-page probe reads no page data. It only tells the service worker
// that Arihant returned a real document, so automatic retries can stop.
try {
  chrome.runtime.sendMessage({ type: 'ARIHANT_NAV_READY' }, () => {
    void chrome.runtime.lastError;
  });
} catch {
  // The extension may be reloaded while this document is starting.
}
