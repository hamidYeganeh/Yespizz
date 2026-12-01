const labels: Readonly<Record<string, readonly [string, string]>> = {
  pending_payment: ["Awaiting payment", "Zahlung ausständig"],
  received: ["Order received", "Bestellung eingegangen"],
  accepted: ["Accepted", "Angenommen"],
  preparing: ["Preparing", "In Vorbereitung"],
  ready: ["Ready for pickup", "Abholbereit"],
  out_for_delivery: ["Out for delivery", "Unterwegs"],
  delivered: ["Delivered", "Zugestellt"],
  rejected: ["Declined", "Abgelehnt"],
  cancelled: ["Cancelled", "Storniert"],
  paid: ["Paid", "Bezahlt"],
  failed: ["Payment failed", "Zahlung fehlgeschlagen"],
  pending: ["Payment pending", "Zahlung ausständig"],
  refund_pending: ["Refund pending", "Rückerstattung ausständig"],
  refunded: ["Refunded", "Rückerstattet"],
  refund_failed: ["Refund requires attention", "Rückerstattung muss geprüft werden"],
};

export function orderStatusLabel(status: string, german: boolean) {
  return (Object.hasOwn(labels, status) ? labels[status]?.[german ? 1 : 0] : undefined) ??
    (german ? "Bestellstatus aktualisiert" : "Order status updated");
}
