import { CHROME_ATTEMPT_SOURCE } from './attempt-protocol.js';

export function classifyCollectorResponse(response, item) {
  const eventId = String(item?.envelope?.eventId ?? '');
  const isAttempt = item?.envelope?.source === CHROME_ATTEMPT_SOURCE;
  const responseEventId = String(response?.data?.eventId ?? '');
  const responseStatus = String(response?.data?.status ?? '');
  const httpStatus = Number(response?.status);

  if (httpStatus >= 200 && httpStatus < 300) {
    const expectedStatus = isAttempt ? 'ATTEMPT_REPORTED' : 'REPORTED';
    if (responseStatus === expectedStatus && responseEventId === eventId) {
      return {
        action: 'ACK',
        status: expectedStatus,
        detail: isAttempt ? 'Vendor attempt recorded by Sunaar.' : 'Recorded by Sunaar.',
      };
    }
    return {
      action: 'RETRY',
      status: 'PENDING_SYNC',
      detail: 'Collector response did not confirm this exact event.',
    };
  }

  if (httpStatus === 409) {
    const explicitDuplicate = response?.data?.code === 'EVENT_DUPLICATE' && responseEventId === eventId;
    if (explicitDuplicate) {
      return {
        action: 'ACK',
        status: 'DUPLICATE',
        detail: 'Collector confirmed this exact event was already recorded.',
      };
    }
    return {
      action: 'SEQUENCE_CONFLICT',
      status: 'REJECTED',
      detail: 'Sequence conflict: collector did not confirm this event as a duplicate.',
    };
  }

  return null;
}
