import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createNavigationRetryController,
  isAllowedArihantLiveRatesUrl,
} from '../src/background/navigation-retry.js';

function createHarness({ reloadRejects = false, updateRejects = false } = {}) {
  const calls = { create: [], update: [], reload: [] };
  const timers = new Map();
  let nextTimerId = 1;
  const tabs = {
    async create(options) {
      calls.create.push(options);
      return { id: 42 };
    },
    async update(tabId, options) {
      calls.update.push([tabId, options]);
      if (updateRejects) throw new Error('tab closed');
      return { id: tabId };
    },
    async reload(tabId, options) {
      calls.reload.push([tabId, options]);
      if (reloadRejects) throw new Error('tab closed');
    },
  };
  const controller = createNavigationRetryController({
    tabs,
    retryDelayMs: 10,
    maxRetries: 2,
    setTimer(callback, delay) {
      const id = nextTimerId;
      nextTimerId += 1;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
  });
  return {
    calls,
    controller,
    timers,
    async fireNextTimer() {
      const next = timers.entries().next();
      if (next.done) return false;
      const [id, timer] = next.value;
      timers.delete(id);
      await timer.callback();
      return true;
    },
  };
}

test('allows only the exact HTTPS Arihant Live Rates page', () => {
  assert.equal(isAllowedArihantLiveRatesUrl('https://www.arihantspot.in/LiveRates.html'), true);
  assert.equal(isAllowedArihantLiveRatesUrl('https://arihantspot.in/LiveRates.html?from=sunaar'), true);
  assert.equal(isAllowedArihantLiveRatesUrl('http://www.arihantspot.in/LiveRates.html'), false);
  assert.equal(isAllowedArihantLiveRatesUrl('https://www.arihantspot.in/www/Trades.htm'), false);
  assert.equal(isAllowedArihantLiveRatesUrl('https://evil.example/LiveRates.html'), false);
});

test('tracks before navigation and a ready signal cancels retry', async () => {
  const harness = createHarness();
  const result = await harness.controller.open('https://www.arihantspot.in/LiveRates.html');

  assert.deepEqual(result, { tabId: 42, retrying: true });
  assert.deepEqual(harness.calls.create, [{ url: 'about:blank', active: false }]);
  assert.deepEqual(harness.calls.update, [[42, {
    url: 'https://www.arihantspot.in/LiveRates.html',
    active: true,
  }]]);
  assert.equal(harness.timers.size, 1);
  assert.equal(harness.controller.markReady(42), true);
  assert.equal(harness.timers.size, 0);
  assert.equal(harness.controller.pendingCount(), 0);
});

test('reloads once after timeout and stops when the retried page is ready', async () => {
  const harness = createHarness();
  await harness.controller.open('https://www.arihantspot.in/LiveRates.html');
  await harness.fireNextTimer();

  assert.deepEqual(harness.calls.reload, [[42, { bypassCache: true }]]);
  assert.equal(harness.controller.isTracking(42), true);
  assert.equal(harness.controller.markReady(42), true);
  assert.equal(harness.timers.size, 0);
});

test('never performs more than two automatic reloads', async () => {
  const harness = createHarness();
  await harness.controller.open('https://www.arihantspot.in/LiveRates.html');
  await harness.fireNextTimer();
  await harness.fireNextTimer();
  await harness.fireNextTimer();

  assert.equal(harness.calls.reload.length, 2);
  assert.equal(harness.controller.pendingCount(), 0);
  assert.equal(harness.timers.size, 0);
});

test('another tab cannot cancel the tracked retry, but tab removal can', async () => {
  const harness = createHarness();
  await harness.controller.open('https://www.arihantspot.in/LiveRates.html');

  assert.equal(harness.controller.markReady(99), false);
  assert.equal(harness.controller.isTracking(42), true);
  assert.equal(harness.controller.cancel(42), true);
  assert.equal(harness.controller.pendingCount(), 0);
});

test('a rejected reload cleans up without leaving another timer', async () => {
  const harness = createHarness({ reloadRejects: true });
  await harness.controller.open('https://www.arihantspot.in/LiveRates.html');
  await harness.fireNextTimer();

  assert.equal(harness.calls.reload.length, 1);
  assert.equal(harness.controller.pendingCount(), 0);
  assert.equal(harness.timers.size, 0);
});

test('a failed initial tab update also cleans up', async () => {
  const harness = createHarness({ updateRejects: true });
  await assert.rejects(
    harness.controller.open('https://www.arihantspot.in/LiveRates.html'),
    /tab closed/,
  );
  assert.equal(harness.controller.pendingCount(), 0);
  assert.equal(harness.timers.size, 0);
});
