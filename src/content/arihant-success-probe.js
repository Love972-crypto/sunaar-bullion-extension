import { ARIHANT_ORDER_RESULT_EVENT, classifyOrderAlert } from './success-signal.js';

const originalAlert = globalThis.alert;

if (typeof originalAlert === 'function') {
  globalThis.alert = function sunaarObservedAlert(...args) {
    const result = classifyOrderAlert(args[0]);
    if (result) {
      globalThis.dispatchEvent(new CustomEvent(ARIHANT_ORDER_RESULT_EVENT, { detail: result }));
    }
    return Reflect.apply(originalAlert, this, args);
  };
}
