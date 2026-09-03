import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COLLECTOR_ORIGIN,
  DEFAULT_COLLECTOR_CONFIG,
  isApprovedAuthEndpoint,
  isApprovedEventEndpoint,
  migrateCollectorConfig,
} from '../src/core/collector-config.js';

const OLD_ORIGIN = 'https://lovepreet11912259.app.n8n.cloud';

test('collector endpoints are hard-pinned to the secure Hostinger origin', () => {
  assert.equal(COLLECTOR_ORIGIN, 'https://n8n-a1nf.srv1541408.hstgr.cloud');
  assert.equal(isApprovedAuthEndpoint(DEFAULT_COLLECTOR_CONFIG.authEndpoint), true);
  assert.equal(isApprovedEventEndpoint(DEFAULT_COLLECTOR_CONFIG.eventEndpoint), true);
  assert.equal(isApprovedAuthEndpoint(`${COLLECTOR_ORIGIN}/webhook/another-auth`), false);
  assert.equal(isApprovedEventEndpoint(`${COLLECTOR_ORIGIN}/webhook/another-event`), false);
  assert.equal(isApprovedAuthEndpoint(`${COLLECTOR_ORIGIN}/webhook/sunaar-bullion-auth?redirect=1`), false);
  assert.equal(isApprovedEventEndpoint('http://n8n-a1nf.srv1541408.hstgr.cloud/webhook/sunaar-bullion-events'), false);
});

test('old n8n Cloud sunaarConfig migrates without dropping local navigation settings', () => {
  const result = migrateCollectorConfig({
    authEndpoint: `${OLD_ORIGIN}/webhook/sunaar-bullion-auth`,
    eventEndpoint: `${OLD_ORIGIN}/webhook/sunaar-bullion-events`,
    arihantUrl: 'https://www.arihantspot.in/LiveRates.html',
    tradesUrl: 'https://www.arihantspot.in/www/Trades.htm',
  });

  assert.equal(result.migrated, true);
  assert.deepEqual(result.config, DEFAULT_COLLECTOR_CONFIG);
});

test('unrecognized custom endpoints are not silently redirected', () => {
  const custom = {
    authEndpoint: 'https://example.com/webhook/sunaar-bullion-auth',
    eventEndpoint: 'https://example.com/webhook/sunaar-bullion-events',
  };
  const result = migrateCollectorConfig(custom);

  assert.equal(result.migrated, false);
  assert.equal(result.config.authEndpoint, custom.authEndpoint);
  assert.equal(result.config.eventEndpoint, custom.eventEndpoint);
  assert.equal(isApprovedAuthEndpoint(result.config.authEndpoint), false);
  assert.equal(isApprovedEventEndpoint(result.config.eventEndpoint), false);
});
