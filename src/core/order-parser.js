const BUY_VALUES = new Set(['B', 'BUY']);
const SELL_VALUES = new Set(['S', 'SELL']);

export function cleanText(value, maxLength = 120) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

export function normalizeSide(value) {
  const side = cleanText(value, 12).toUpperCase().replace(/[^A-Z]/g, '');
  if (BUY_VALUES.has(side)) return 'BUY';
  if (SELL_VALUES.has(side)) return 'SELL';
  return side;
}

export function decimalString(value) {
  const match = cleanText(value, 60).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  if (!match) return '';
  const [integer, decimal] = match[0].split('.');
  const normalizedInteger = String(Number(integer));
  if (!decimal) return normalizedInteger;
  const trimmedDecimal = decimal.replace(/0+$/, '');
  return trimmedDecimal ? `${normalizedInteger}.${trimmedDecimal}` : normalizedInteger;
}

export function normalizeSymbol(value) {
  return cleanText(value, 80).toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function parseArihantRow(cellValues, source) {
  const cells = Array.from(cellValues ?? [], (cell) => cleanText(cell, 120));
  if (cells.length < 4) return null;

  const symbol = cells[0];
  const side = normalizeSide(cells[1]);
  const quantity = decimalString(cells[2]);
  const price = decimalString(cells[3]);

  if (!symbol || !quantity || !price || !['BUY', 'SELL'].includes(side)) return null;

  const isPending = source === 'ARIHANT_PENDING_DOM';
  const orderId = isPending ? cleanText(cells[4], 100) : '';

  return {
    source,
    orderId: orderId || null,
    symbol,
    side,
    quantity,
    price,
    status: isPending ? 'PENDING' : 'TRADE',
    confidence: orderId ? 'HIGH' : 'LOW',
    rowFingerprint: [normalizeSymbol(symbol), side, quantity, price, orderId].join('|'),
  };
}

export function intentMatchesCandidate(intent, candidate, now = Date.now()) {
  if (!intent || !candidate || candidate.side !== 'BUY') return false;
  if (Number(intent.expiresAt || 0) < now) return false;

  const expectedSource = intent.mode === 'PENDING' ? 'ARIHANT_PENDING_DOM' : 'ARIHANT_TRADES_DOM';
  if (candidate.source !== expectedSource) return false;
  if (decimalString(intent.quantity) !== decimalString(candidate.quantity)) return false;

  const intentSymbol = normalizeSymbol(intent.symbol || intent.scripCode);
  const candidateSymbol = normalizeSymbol(candidate.symbol);
  const symbolMatches = !intentSymbol || !candidateSymbol ||
    intentSymbol.includes(candidateSymbol) || candidateSymbol.includes(intentSymbol);

  if (intent.mode === 'PENDING') {
    const expectedPrice = Number(decimalString(intent.quotedPrice));
    const actualPrice = Number(decimalString(candidate.price));
    if (Number.isFinite(expectedPrice) && Number.isFinite(actualPrice) &&
        Math.abs(expectedPrice - actualPrice) > 0.01) return false;
  }

  return symbolMatches;
}
