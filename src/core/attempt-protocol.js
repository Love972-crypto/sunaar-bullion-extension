import { decimalString } from './order-parser.js';
import {
  EXTENSION_VERSION,
  PARSER_VERSION,
  safeSheetText,
} from './protocol.js';

export const CHROME_ATTEMPT_SOURCE = 'ARIHANT_CHROME_BUY_ATTEMPT';
export const ATTEMPT_STATUSES = Object.freeze(['ATTEMPTED', 'ERROR', 'CONFIRMED']);

export function buildAttemptEnvelope({
  vendor,
  deviceId,
  sequence,
  eventId,
  intent,
  status,
  errorMessage = '',
  candidate = null,
  capturedAt = new Date().toISOString(),
}) {
  const safeStatus = ATTEMPT_STATUSES.includes(status) ? status : '';
  const safeEventId = safeSheetText(eventId, 100);
  const safeAttemptId = safeSheetText(intent?.attemptId, 100);
  const safeDeviceId = safeSheetText(deviceId, 100);
  const vendorId = safeSheetText(vendor?.id, 80);
  const sequenceNumber = Number(sequence);
  const attemptedTime = Date.parse(intent?.attemptedAt ?? '');
  const observedTime = Date.parse(candidate?.observedAt ?? capturedAt);
  const attemptedAt = Number.isFinite(attemptedTime) ? new Date(attemptedTime).toISOString() : '';
  const observedAt = Number.isFinite(observedTime) ? new Date(observedTime).toISOString() : '';
  const safeError = safeStatus === 'ERROR' ? safeSheetText(errorMessage, 180) : '';

  if (!/^evt_[A-Za-z0-9_-]{8,96}$/.test(safeEventId) ||
      !/^att_[A-Za-z0-9_-]{8,96}$/.test(safeAttemptId) ||
      !safeDeviceId || !vendorId || !safeStatus || !attemptedAt || !observedAt ||
      !Number.isSafeInteger(sequenceNumber) || sequenceNumber < 1 ||
      (safeStatus === 'ERROR' && !safeError)) {
    throw new Error('Attempt event identity or outcome is invalid.');
  }

  return {
    schemaVersion: 1,
    eventId: safeEventId,
    deviceId: safeDeviceId,
    vendorId,
    vendorCode: safeSheetText(vendor?.code, 60),
    vendorName: safeSheetText(vendor?.name, 100),
    sequence: sequenceNumber,
    source: CHROME_ATTEMPT_SOURCE,
    capturedAt: observedAt,
    attemptedAt,
    parserVersion: PARSER_VERSION,
    extensionVersion: EXTENSION_VERSION,
    pagePath: '/www/BuySell.htm',
    attempt: {
      attemptId: safeAttemptId,
      symbol: safeSheetText(candidate?.symbol || intent?.symbol, 80),
      scripCode: safeSheetText(intent?.scripCode, 40),
      side: 'BUY',
      quantity: decimalString(candidate?.quantity ?? intent?.quantity),
      quotedPrice: decimalString(candidate?.price ?? intent?.quotedPrice),
      mode: intent?.mode === 'PENDING' ? 'PENDING' : 'MARKET',
      status: safeStatus,
      errorMessage: safeError,
      orderId: safeSheetText(candidate?.orderId, 100),
      confidence: safeSheetText(candidate?.confidence, 20),
      ledgerSource: safeSheetText(candidate?.source, 40),
    },
  };
}
