export const ARIHANT_ORDER_RESULT_EVENT = 'sunaar:arihant-order-result';

export function classifyOrderAlert(message) {
  const text = String(message ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180);
  if (!text) return null;
  return {
    status: text.toLowerCase() === 'order placed successfully' ? 'CONFIRMED' : 'ERROR',
    message: text,
  };
}
