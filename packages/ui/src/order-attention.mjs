export const paymentWaitMinutes = 30;
export const restaurantWaitMinutes = 5;

export const attentionCondition = `
  payment IN ('refund_pending', 'refund_failed')
  OR (stage='pending_payment' AND payment='pending' AND date<=?)
  OR (stage='received' AND payment='paid' AND coalesce(
    (SELECT max(json_extract(value,'$.at')) FROM json_each(events)
     WHERE json_extract(value,'$.stage')='received'), date)<=?)
  OR (stage IN ('accepted','preparing','ready','out_for_delivery') AND payment='paid' AND coalesce(
    julianday(json_extract(data,'$.estimatedAt')),
    julianday(json_extract(data,'$.scheduledAt')),
    julianday(coalesce((SELECT json_extract(value,'$.at') FROM json_each(events)
      WHERE json_extract(value,'$.stage')='received' ORDER BY key LIMIT 1), date))
      + json_extract(data,'$.etaMinutes') / 1440.0
  ) <= julianday(?))
`;

export function attentionCutoffs(now = Date.now()) {
  return [paymentWaitMinutes, restaurantWaitMinutes, 0].map(minutes => new Date(now - minutes * 60_000).toISOString());
}
