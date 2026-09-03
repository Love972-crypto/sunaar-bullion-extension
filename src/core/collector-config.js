export const COLLECTOR_ORIGIN = 'https://n8n-a1nf.srv1541408.hstgr.cloud';

export const AUTH_WEBHOOK_PATH = '/webhook/sunaar-bullion-auth';
export const EVENT_WEBHOOK_PATH = '/webhook/sunaar-bullion-events';

export const DEFAULT_COLLECTOR_CONFIG = Object.freeze({
  authEndpoint: `${COLLECTOR_ORIGIN}${AUTH_WEBHOOK_PATH}`,
  eventEndpoint: `${COLLECTOR_ORIGIN}${EVENT_WEBHOOK_PATH}`,
  arihantUrl: 'https://www.arihantspot.in/LiveRates.html',
  tradesUrl: 'https://www.arihantspot.in/www/Trades.htm',
});

const LEGACY_COLLECTOR_ORIGINS = new Set([
  'https://lovepreet11912259.app.n8n.cloud',
]);

function hasExactEndpoint(value, origin, pathname) {
  try {
    const url = new URL(value);
    return url.origin === origin &&
      url.pathname === pathname &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash;
  } catch {
    return false;
  }
}

export function isApprovedAuthEndpoint(value) {
  return hasExactEndpoint(value, COLLECTOR_ORIGIN, AUTH_WEBHOOK_PATH);
}

export function isApprovedEventEndpoint(value) {
  return hasExactEndpoint(value, COLLECTOR_ORIGIN, EVENT_WEBHOOK_PATH);
}

function isLegacyEndpoint(value, pathname) {
  for (const origin of LEGACY_COLLECTOR_ORIGINS) {
    if (hasExactEndpoint(value, origin, pathname)) return true;
  }
  return false;
}

export function migrateCollectorConfig(rawConfig) {
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
    return { config: { ...DEFAULT_COLLECTOR_CONFIG }, migrated: true };
  }

  const config = { ...DEFAULT_COLLECTOR_CONFIG, ...rawConfig };
  let migrated = false;

  if (isLegacyEndpoint(config.authEndpoint, AUTH_WEBHOOK_PATH)) {
    config.authEndpoint = DEFAULT_COLLECTOR_CONFIG.authEndpoint;
    migrated = true;
  }
  if (isLegacyEndpoint(config.eventEndpoint, EVENT_WEBHOOK_PATH)) {
    config.eventEndpoint = DEFAULT_COLLECTOR_CONFIG.eventEndpoint;
    migrated = true;
  }

  return { config, migrated };
}
