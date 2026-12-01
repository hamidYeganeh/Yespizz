type OrderTiming = {
  date: string;
  etaMinutes: number;
  scheduledAt?: string;
  estimatedAt?: string;
  events: { stage: string; at: string }[];
};

export function orderDeliveryTime(order: OrderTiming): string {
  if (order.estimatedAt) return order.estimatedAt;
  if (order.scheduledAt) return order.scheduledAt;
  const paidAt = order.events.find(event => event.stage === "received")?.at ?? order.date;
  return new Date(Date.parse(paidAt) + order.etaMinutes * 60_000).toISOString();
}
