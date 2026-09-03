import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyCollectorResponse } from '../src/core/delivery-protocol.js';

const attemptItem = { envelope: { eventId: 'evt_attempt_12345678', source: 'ARIHANT_CHROME_BUY_ATTEMPT' } };

test('acknowledges only an exact vendor-attempt success response', () => {
  assert.equal(
    classifyCollectorResponse({
      status: 201,
      data: { status: 'ATTEMPT_REPORTED', eventId: attemptItem.envelope.eventId },
    }, attemptItem).action,
    'ACK',
  );
  for (const response of [
    { status: 200, data: { status: 'ATTEMPT_REPORTED' } },
    { status: 200, data: { status: 'ATTEMPT_REPORTED', eventId: 'evt_other' } },
    { status: 200, data: { status: 'REPORTED', eventId: attemptItem.envelope.eventId } },
  ]) {
    assert.equal(classifyCollectorResponse(response, attemptItem).action, 'RETRY');
  }
});

test('acknowledges a 409 only for an explicit matching Event ID duplicate', () => {
  const duplicate = classifyCollectorResponse({
    status: 409,
    data: { code: 'EVENT_DUPLICATE', eventId: attemptItem.envelope.eventId },
  }, attemptItem);
  assert.equal(duplicate.action, 'ACK');
  assert.equal(duplicate.status, 'DUPLICATE');

  for (const data of [
    { eventId: attemptItem.envelope.eventId },
    { code: 'EVENT_DUPLICATE', eventId: 'evt_other' },
    { code: 'SEQUENCE_CONFLICT', eventId: attemptItem.envelope.eventId },
  ]) {
    const conflict = classifyCollectorResponse({ status: 409, data }, attemptItem);
    assert.equal(conflict.action, 'SEQUENCE_CONFLICT');
    assert.equal(conflict.status, 'REJECTED');
  }
});
