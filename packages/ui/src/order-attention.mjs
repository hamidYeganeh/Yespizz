export const paymentWaitMinutes = 30;
export const restaurantWaitMinutes = 5;

export const attentionCondition = `
  payment IN ('refund_pending', 'refund_failed')
  OR (stage='pending_payment' AND payment='pending' AND date<=?)
  OR (stage='received' AND payment='paid' AND coalesce(
    (SELECT max(json_extract(value,'$.at')) FROM json_each(events)
     WHERE json_extract(value,'$.stage')='received'), date)<=?)
`;

export function attentionCutoffs(now = Date.now()) {
  return [paymentWaitMinutes, restaurantWaitMinutes].map(minutes => new Date(now - minutes * 60_000).toISOString());
}
