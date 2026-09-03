export const EXTENSION_VERSION = '0.3.0';
export const PARSER_VERSION = '1.0.0';

export function safeSheetText(value, maxLength = 120) {
  const text = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
  return /^[=+\-@]/.test(text) ? `'${text}` : text;
}

export function sanitizeCandidate(candidate) {
  const allowedSources = new Set(['ARIHANT_PENDING_DOM', 'ARIHANT_TRADES_DOM']);
  const source = allowedSources.has(candidate?.source) ? candidate.source : '';
  const side = String(candidate?.side ?? '').toUpperCase() === 'BUY' ? 'BUY' : '';
  const quantity = String(candidate?.quantity ?? '').slice(0, 32);
  const price = String(candidate?.price ?? '').slice(0, 32);
  const ledgerIndex = Number(candidate?.ledgerIndex);
  if (!source || !side || !quantity || !price ||
      !Number.isSafeInteger(ledgerIndex) || ledgerIndex < 0 || ledgerIndex > 1000) return null;

  return {
    source,
    orderId: candidate.orderId ? safeSheetText(candidate.orderId, 100) : null,
    symbol: safeSheetText(candidate.symbol, 80),
    side,
    quantity,
    price,
    status: source === 'ARIHANT_PENDING_DOM' ? 'PENDING' : 'TRADE',
    confidence: candidate.orderId ? 'HIGH' : 'LOW',
    rowFingerprint: safeSheetText(candidate.rowFingerprint, 260),
    ledgerIndex,
    pagePath: source === 'ARIHANT_PENDING_DOM' ? '/www/Orders.htm' : '/www/Trades.htm',
    observedAt: new Date().toISOString(),
  };
}

export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function bytesToBase64Url(bytes) {
  let binary = '';
  for (const byte of new Uint8Array(bytes)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export async function sha256Base64Url(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return bytesToBase64Url(digest);
}

export function randomId(prefix = 'evt') {
  return `${prefix}_${crypto.randomUUID()}`;
}
