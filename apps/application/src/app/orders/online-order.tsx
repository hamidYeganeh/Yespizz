"use client";

import Link from "next/link";
import Image from "next/image";
import { ChevronLeft, MapPin, Check, ShoppingBag, Star } from "@repo/icons";
import { BackLink } from "../components/back-link";
import { menu } from "../menu/[id]/catalog";
import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Button, Card, Input } from "@heroui/react";
import { useFormatter, useLocale } from "next-intl";
import { signInHref } from "@/lib/sign-in-return";
import { commerceApi, CommerceRequestError } from "@/lib/commerce-client";
import { configuredBasketKey } from "../payment/cart";

export type OnlineOrderData = {
  reference: string; date: string; stage: string; paymentStatus: string; total: number;
  address: { line: string; unit?: string; city: string; postalCode: string; point?: { lat: number; lng: number } };
  lines: { id: string; name: string; quantity: number; unitPrice: number; size?: string; toppings: string[]; removed: string[] }[];
  etaMinutes: number; scheduledAt?: string; estimatedAt?: string;
  events: { stage: string; at: string; reason?: string }[];
  courierLocation?: { lat: number; lng: number; at: string; routingAvailable?: boolean };
};

const labels: Record<string, [string, string]> = {
  pending_payment: ["Awaiting payment", "Zahlung ausständig"], received: ["Order received", "Bestellung eingegangen"],
  accepted: ["Accepted", "Angenommen"], preparing: ["Preparing", "In Vorbereitung"], ready: ["Ready", "Bereit"],
  out_for_delivery: ["Out for delivery", "Unterwegs"], delivered: ["Delivered", "Zugestellt"], rejected: ["Declined", "Abgelehnt"],
  cancelled: ["Cancelled", "Storniert"], paid: ["Paid", "Bezahlt"], failed: ["Payment failed", "Zahlung fehlgeschlagen"],
  pending: ["Payment pending", "Zahlung ausständig"], refund_pending: ["Refund pending", "Rückerstattung ausständig"],
  refunded: ["Refunded", "Rückerstattet"], refund_failed: ["Refund requires attention", "Rückerstattung muss geprüft werden"],
};

export function OnlineOrder({ reference, cancel = false }: { reference: string; cancel?: boolean }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const access = params.get("access") ?? "";
  const suffix = access ? `?access=${encodeURIComponent(access)}` : "";
  const path = `orders/${encodeURIComponent(reference)}`;
  const [order, setOrder] = useState<OnlineOrderData | null>(null);
  const [error, setError] = useState<"unavailable" | "connection" | null>(null);
  const [actionError, setActionError] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const german = useLocale().startsWith("de");
  const fmt = useFormatter();
  const name = (value: string) => labels[value]?.[german ? 1 : 0] ?? value;
  const trackingRevision = useRef(0);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let live = true;
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      const revision = trackingRevision.current;
      try {
        const value = await commerceApi<OnlineOrderData>(`${path}/tracking${suffix}`, "GET", undefined, AbortSignal.timeout(8000));
        if (!live || revision !== trackingRevision.current) return;
        setOrder(value);
        setError(null);
        if (value.paymentStatus === "paid") {
          const key = `yespizz-checkout-${value.reference}`;
          const basket = sessionStorage.getItem(key);
          const current = JSON.stringify([localStorage.getItem("yespiz-basket") ?? "{}", localStorage.getItem(configuredBasketKey) ?? "[]"]);
          if (basket && basket === current) {
            localStorage.removeItem("yespiz-basket");
            localStorage.removeItem(configuredBasketKey);
            window.dispatchEvent(new Event("storage"));
            void commerceApi("me/cart", "PUT", { value: { simple: {}, configured: [] } }).catch(() => {});
          }
          sessionStorage.removeItem(key);
          const orderKey = sessionStorage.getItem(`yespizz-checkout-key-${value.reference}`);
          if (orderKey) {
            sessionStorage.removeItem(`yespizz-open-checkout-${orderKey}`);
            sessionStorage.removeItem(`yespizz-checkout-key-${value.reference}`);
          }
        }
      } catch (failure) {
        if (!live || revision !== trackingRevision.current) return;
        const unavailable = failure instanceof CommerceRequestError && [401, 403, 404].includes(failure.status);
        if (unavailable) setOrder(null);
        setError(unavailable ? "unavailable" : "connection");
      } finally {
        loading = false;
      }
    }
    void load();
    const interval = setInterval(load, 7000);
    window.addEventListener("online", load);
    return () => {
      live = false;
      clearInterval(interval);
      window.removeEventListener("online", load);
    };
  }, [path, suffix, refresh]);

  async function action(type: "cancel" | "payment") {
    setBusy(true);
    setActionError("");
    try {
      if (type === "cancel") {
        const cancelled = await commerceApi<OnlineOrderData>(`${path}/cancel${suffix}`, "POST", { reason });
        trackingRevision.current++;
        setOrder(cancelled);
        setError(null);
      }
      else {
        const result = await commerceApi<{ url: string | null }>(`${path}/payment${suffix}`, "POST", {});
        if (result.url) window.location.assign(result.url);
        else setRefresh(value => value + 1);
      }
    } catch (failure) { setActionError(failure instanceof Error ? failure.message : "The request could not be completed."); }
    finally { setBusy(false); }
  }

  const cancellable = order && ["received", "accepted"].includes(order.stage);
  const estimated = order?.estimatedAt ?? order?.scheduledAt ?? (order ? new Date(Date.parse(order.date) + order.etaMinutes * 60000).toISOString() : undefined);
  const dish = menu.find(item => item.id === order?.lines[0]?.id);
  const location = order?.stage === "out_for_delivery" ? order.courierLocation : undefined;
  const staleLocation = location && Date.now() - Date.parse(location.at) > 120_000;

  async function copyReference() {
    try {
      await navigator.clipboard.writeText(reference);
      setCopyStatus(german ? "Bestellnummer kopiert." : "Order number copied.");
    } catch {
      setCopyStatus(german ? "Bestellnummer bitte manuell kopieren." : "Select the order number to copy it manually.");
    }
  }
  return <main className="checkout order-receipt live-receipt">
    <header><BackLink href="/orders" aria-label={german ? "Bestellungen" : "Orders"}><ChevronLeft/></BackLink><h1>{german ? "Bestelldetails" : "Order details"}</h1></header>
    <Card className="checkout-card">
      <Card.Content>

        {error && <div>
          <p role="alert">{error === "unavailable"
            ? (german ? "Diese Bestellung ist nicht verfügbar. Prüfe, ob du mit dem richtigen Konto angemeldet bist." : "This order is unavailable. Check that you’re signed in with the right account.")
            : order
              ? (german ? "Die Aktualisierung ist fehlgeschlagen. Du siehst den zuletzt geladenen Stand." : "Could not refresh the order. You’re seeing its last loaded status.")
              : (german ? "Die Bestellung konnte nicht geladen werden." : "Could not load the order.")}</p>
          {error === "unavailable" && <Link href={signInHref(pathname)}>{german ? "Anmelden" : "Sign in"}</Link>}
          <Button size="sm" variant="secondary" onPress={() => setRefresh(value => value + 1)}>
            {german ? "Erneut versuchen" : "Try again"}
          </Button>
        </div>}
        {!order && !error && <p role="status">{german ? "Bestellung wird geladen …" : "Loading order…"}</p>}
        {order && <>
          <section className="receipt-hero"><div><span className="receipt-payment">{order.paymentStatus === "paid" ? <Check/> : <ShoppingBag/>}{name(order.paymentStatus)}</span><h2 role="status">{name(order.stage)}</h2><time dateTime={order.date}>{fmt.dateTime(new Date(order.date), {dateStyle:"medium", timeZone:"Europe/Vienna"})}</time></div>{dish && <Image src={dish.image} width={140} height={140} alt=""/>}</section>
          {estimated && !["delivered", "cancelled", "rejected"].includes(order.stage) && <p>{german ? "Voraussichtlich" : "Estimated delivery"} {fmt.dateTime(new Date(estimated), { timeZone: "Europe/Vienna", dateStyle: "medium", timeStyle: "short" })}</p>}
          <div className="receipt-address"><MapPin/><div><small>{german ? "Lieferadresse" : "Delivery address"}</small><p>{[order.address.line, order.address.unit, order.address.postalCode, order.address.city].filter(Boolean).join(", ")}</p></div></div>
          <section className="receipt-items"><h2>{german ? "Bestellübersicht" : "Order summary"}</h2><ul>{order.lines.map((line, index) => <li key={`${line.id}-${index}`}>{line.quantity} × {line.name}{line.size && ` · ${line.size}`}{line.toppings.length > 0 && ` · +${line.toppings.join(", ")}`}{line.removed.length > 0 && ` · −${line.removed.join(", ")}`}</li>)}</ul>
          <p className="receipt-total"><span>{german ? "Gesamt" : "Total"}</span><strong>{fmt.number(order.total / 100, { style: "currency", currency: "EUR" })}</strong></p></section>
          <details className="receipt-history" open={order.stage !== "delivered"}><summary>{german ? "Verlauf" : "Order timeline"}</summary><ol className="receipt-events">{order.events.map((event, index) => <li key={index}><strong>{name(event.stage)}</strong><time dateTime={event.at}>{fmt.dateTime(new Date(event.at), { timeZone: "Europe/Vienna", timeStyle: "short" })}</time>{event.reason && ` · ${event.reason}`}</li>)}</ol></details>
          {order.stage === "out_for_delivery" && !order.courierLocation && <p>
            {german ? "Noch keine Standortmeldung. Deine Bestellung ist unterwegs." : "Your order is on the way. No courier location has been shared yet."}
          </p>}
          {location?.routingAvailable === false && !staleLocation && <p>{german ? "Die Live-Fahrzeit ist derzeit nicht verfügbar. Die angezeigte Lieferzeit ist eine Schätzung." : "Live travel time is unavailable. The delivery time shown is an estimate."}</p>}
          {location && <p>
            {german ? "Letzte Standortmeldung" : "Last courier update"}{" "}
            <time dateTime={location.at}>{fmt.dateTime(new Date(location.at), { timeZone: "Europe/Vienna", timeStyle: "short" })}</time>
            {staleLocation ? <> · {german ? "Der Standort ist nicht mehr aktuell." : "This location is out of date."}</> :
              <> · <a target="_blank" rel="noreferrer" href={`https://www.openstreetmap.org/?mlat=${location.lat}&mlon=${location.lng}#map=16/${location.lat}/${location.lng}`}>
                {german ? "Auf der Karte anzeigen" : "View on map"}
              </a></>}
          </p>}
          <p><span className="receipt-reference">{reference}</span>{" "}
            <Button size="sm" variant="outline" onPress={() => void copyReference()}>{german ? "Bestellnummer kopieren" : "Copy order number"}</Button>
          </p>
          <span role="status">{copyStatus}</span>
          <p><Link href={`/profile/help/chat?order=${encodeURIComponent(reference)}${access ? `&access=${encodeURIComponent(access)}` : ""}`}>{german ? "Hilfe zur Bestellung" : "Get help with this order"}</Link></p>
          {order.stage === "delivered" && <Link className="receipt-review-action" href={`/orders/review?order=${encodeURIComponent(reference)}${access ? "&access=" + encodeURIComponent(access) : ""}`}><Star/>{german ? "Bestellung bewerten" : "Review your order"}</Link>}
          {actionError && <p role="alert">{actionError}</p>}
          {order.stage === "pending_payment" && <>
            <p role="status">{order.paymentStatus === "failed"
              ? (german ? "Die Zahlung ist fehlgeschlagen. Du kannst sie erneut versuchen." : "The payment failed. You can try again.")
              : (german ? "Wenn du bereits bezahlt hast, warte hier auf die Bestätigung. Der Status aktualisiert sich automatisch." : "If you already paid, wait here for confirmation. The status updates automatically.")}</p>
            <Button isDisabled={busy} onPress={() => void action("payment")}>{order.paymentStatus === "failed"
              ? (german ? "Zahlung erneut versuchen" : "Retry payment")
              : (german ? "Zahlung fortsetzen" : "Resume payment")}</Button>
          </>}
          {cancellable && (cancel ? <><label>{german ? "Grund" : "Reason"}<Input value={reason} onChange={event => setReason(event.target.value)} /></label>
            <Button variant="danger" isDisabled={busy} onPress={() => void action("cancel")}>{german ? "Bestellung stornieren" : "Cancel order"}</Button></>
            : <Link href={`/${path}/cancel${suffix}`}>{german ? "Stornieren" : "Cancel order"}</Link>)}
        </>}
      </Card.Content>
    </Card>
  </main>;
}
