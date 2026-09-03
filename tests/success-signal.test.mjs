import test from 'node:test';
import assert from 'node:assert/strict';
import { ARIHANT_ORDER_RESULT_EVENT, classifyOrderAlert } from '../src/content/success-signal.js';

test('classifies bounded Arihant result alerts for the active BUY attempt', () => {
  assert.equal(ARIHANT_ORDER_RESULT_EVENT, 'sunaar:arihant-order-result');
  assert.deepEqual(classifyOrderAlert('Order Placed Successfully'), {
    status: 'CONFIRMED', message: 'Order Placed Successfully',
  });
  assert.equal(classifyOrderAlert('  ORDER   PLACED SUCCESSFULLY  ').status, 'CONFIRMED');
  assert.deepEqual(classifyOrderAlert('Insufficient margin'), {
    status: 'ERROR', message: 'Insufficient margin',
  });
  assert.equal(classifyOrderAlert('   '), null);
  assert.equal(classifyOrderAlert('x'.repeat(300)).message.length, 180);
});
