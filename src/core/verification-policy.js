export const ARIHANT_BUY_PATH = '/www/BuySell.htm';

const LEDGER_BY_MODE = Object.freeze({
  MARKET: Object.freeze({
    source: 'ARIHANT_TRADES_DOM',
    path: '/www/Trades.htm',
  }),
  PENDING: Object.freeze({
    source: 'ARIHANT_PENDING_DOM',
    path: '/www/Orders.htm',
  }),
});

export function expectedLedgerForMode(mode) {
  return LEDGER_BY_MODE[mode === 'PENDING' ? 'PENDING' : 'MARKET'];
}

export function ledgerSourceForPath(pathname) {
  const path = String(pathname ?? '').toLowerCase();
  if (path === '/www/orders.htm') return 'ARIHANT_PENDING_DOM';
  if (path === '/www/trades.htm') return 'ARIHANT_TRADES_DOM';
  return '';
}

export function isNewestLedgerCandidate(candidate) {
  return Number(candidate?.ledgerIndex) === 0;
}

export function intentCanUseLedger(intent, context, now = Date.now()) {
  if (!intent || !Number.isInteger(context?.tabId)) return false;
  if (intent.originTabId !== context.tabId) return false;
  if (Number(intent.expiresAt || 0) <= now) return false;

  const confirmedAt = Date.parse(intent.successConfirmedAt ?? '');
  const attemptedAt = Date.parse(intent.attemptedAt ?? '');
  if (!Number.isFinite(confirmedAt) || !Number.isFinite(attemptedAt)) return false;
  if (confirmedAt < attemptedAt || confirmedAt > now) return false;
  if (String(context.referrerPath ?? '').toLowerCase() !== ARIHANT_BUY_PATH.toLowerCase()) return false;

  const expected = expectedLedgerForMode(intent.mode);
  const source = String(context.source ?? '');
  const pathname = String(context.pathname ?? '').toLowerCase();
  return source === expected.source && pathname === expected.path.toLowerCase();
}
