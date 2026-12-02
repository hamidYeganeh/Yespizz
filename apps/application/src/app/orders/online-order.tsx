"use client";

import Link from "next/link";
import Image from "next/image";
import { ChevronLeft, MapPin, Check, ShoppingBag, Star } from "@repo/icons";
import { orderDeliveryTime } from "@repo/ui/order-delivery-time";
import { BackLink } from "../components/back-link";
import { menu } from "../menu/[id]/catalog";
import { useEffect, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Button, Card, Input } from "@heroui/react";
import { useFormatter, useLocale } from "next-intl";
import { signInHref } from "@/lib/sign-in-return";
import { orderStatusLabel } from "@repo/ui/order-status";
import { commerceApi, CommerceRequestError } from "@/lib/commerce-client";
import { configuredBasketKey } from "../payment/cart";
import { OpenPaymentApp } from "../payment/open-payment-app";

export type OnlineOrderData = {
  reference: string; date: string; stage: string; paymentStatus: string; total: number;
  address: { line: string; unit?: string; city: string; postalCode: string; point?: { lat: number; lng: number } };
  lines: { id: string; name: string; quantity: number; unitPrice: number; size?: string; toppings: string[]; removed: string[] }[];
  etaMinutes: number; scheduledAt?: string; estimatedAt?: string;
  events: { stage: string; at: string; reason?: string }[];
  courierLocation?: { lat: number; lng: number; at: string; routingAvailable?: boolean };
};

const nextSteps: Record<string, [string, string]> = {
  received: ["Payment confirmed. We’re waiting for a restaurant to accept your order.", "Zahlung bestätigt. Wir warten darauf, dass ein Restaurant deine Bestellung annimmt."],
  accepted: ["The restaurant has accepted your order and will start preparing it.", "Das Restaurant hat deine Bestellung angenommen und beginnt mit der Zubereitung."],
  preparing: ["The restaurant is preparing your order.", "Das Restaurant bereitet deine Bestellung zu."],
  ready: ["Your order is ready. We’ll update this page when the courier picks it up.", "Deine Bestellung ist fertig. Sobald sie abgeholt wird, aktualisieren wir diese Seite."],
  refund_pending: ["Your refund is being processed. You can check its status here.", "Deine Rückerstattung wird bearbeitet. Den aktuellen Status siehst du hier."],
  refund_failed: ["Your refund needs review. Open order help to contact support.", "Deine Rückerstattung muss geprüft werden. Kontaktiere den Support über die Bestellhilfe."],
};

export function OnlineOrder({ reference, cancel = false }: { reference: string; cancel?: boolean }) {
  const params = useSearchParams();
  const returnedFromPayment = params.get("payment") === "return";
  const pathname = usePathname();
  const access = params.get("access") ?? "";
  const suffix = access ? `?access=${encodeURIComponent(access)}` : "";
  const path = `orders/${encodeURIComponent(reference)}`;
  const trackingKey = path + suffix;
  const [snapshot, setSnapshot] = useState<{
    key: string;
    order: OnlineOrderData;
    checkedAt: string;
  } | null>(null);
  const currentSnapshot = snapshot?.key === trackingKey ? snapshot : null;
  const order = currentSnapshot?.order;
  const [error, setError] = useState<"unavailable" | "connection" | null>(null);
  const [actionError, setActionError] = useState("");
  const [deliveryTimeUnavailable, setDeliveryTimeUnavailable] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const actionInFlight = useRef(false);
  const [copyStatus, setCopyStatus] = useState("");
  const german = useLocale().startsWith("de");
  const fmt = useFormatter();
  const name = (value: string) => orderStatusLabel(value, german);
  const trackingRevision = useRef(0);
  const [refresh, setRefresh] = useState(0);
  const connectionUnavailable = error === "connection";

  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    const offline = () => setError(current => current === "unavailable" ? current : "connection");
    async function load() {
      if (loading || document.visibilityState !== "visible") return;
      if (!navigator.onLine) {
        offline();
        return;
      }
      loading = true;
      const revision = trackingRevision.current;
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
        const value = await commerceApi<OnlineOrderData>(`${path}/tracking${suffix}`, "GET", undefined, signal);
        if (controller.signal.aborted || revision !== trackingRevision.current) return;
        setSnapshot({ key: trackingKey, order: value, checkedAt: new Date().toISOString() });
        setError(navigator.onLine ? null : "connection");
        if (value.paymentStatus !== "paid") return;
        try {
          const key = `yespizz-checkout-${value.reference}`;
          const basket = sessionStorage.getItem(key);
          const simple = localStorage.getItem("yespiz-basket") ?? "{}";
          const configured = localStorage.getItem(configuredBasketKey) ?? "[]";
          const current = JSON.stringify([simple, configured]);
          if (basket && basket === current) {
            const clearIfUnchanged = { simple: JSON.parse(simple), configured: JSON.parse(configured) };
            localStorage.removeItem("yespiz-basket");
            localStorage.removeItem(configuredBasketKey);
            window.dispatchEvent(new Event("storage"));
            void commerceApi("me/cart", "PATCH", { clearIfUnchanged }).catch(() => {});
          }
          sessionStorage.removeItem(key);
          const orderKey = sessionStorage.getItem(`yespizz-checkout-key-${value.reference}`);
          if (orderKey) {
            sessionStorage.removeItem(`yespizz-open-checkout-${orderKey}`);
            sessionStorage.removeItem(`yespizz-checkout-key-${value.reference}`);
          }
        } catch {
          // Storage access is optional for tracking and may be blocked by the browser.
        }
      } catch (failure) {
        if (controller.signal.aborted || revision !== trackingRevision.current) return;
        const unavailable = failure instanceof CommerceRequestError && [401, 403, 404].includes(failure.status);
        if (unavailable) setSnapshot(null);
        setError(unavailable ? "unavailable" : "connection");
      } finally {
        loading = false;
      }
    }
    void load();
    const interval = setInterval(load, 7000);
    document.addEventListener("visibilitychange", load);
    window.addEventListener("pageshow", load);
    window.addEventListener("online", load);
    window.addEventListener("offline", offline);
    return () => {
      controller.abort();
      clearInterval(interval);
      document.removeEventListener("visibilitychange", load);
      window.removeEventListener("pageshow", load);
      window.removeEventListener("online", load);
      window.removeEventListener("offline", offline);
    };
  }, [path, suffix, trackingKey, refresh]);

  async function action(type: "cancel" | "payment" | "payment-status") {
    if (actionInFlight.current || connectionUnavailable || !navigator.onLine) return;
    actionInFlight.current = true;
    setBusy(true);
    setActionError("");
    setDeliveryTimeUnavailable(false);
    try {
      if (type === "cancel") {
        const cancelled = await commerceApi<OnlineOrderData>(`${path}/cancel${suffix}`, "POST", { reason }, AbortSignal.timeout(20_000));
        trackingRevision.current++;
        setSnapshot({ key: trackingKey, order: cancelled, checkedAt: new Date().toISOString() });
        setError(null);
      }
      else if (type === "payment-status") {
        await commerceApi(`${path}/payment-status${suffix}`, "POST", {}, AbortSignal.timeout(24_000));
        setRefresh(value => value + 1);
      } else {
        const result = await commerceApi<{ url: string | null }>(`${path}/payment${suffix}`, "POST", {}, AbortSignal.timeout(20_000));
        if (result?.url === null) setRefresh(value => value + 1);
        else if (typeof result?.url === "string" && result.url.trim()) window.location.assign(result.url);
        else throw new Error(german ? "Die Zahlungsantwort war unvollständig. Bitte versuche es erneut." : "The payment response was incomplete. Please try again.");
      }
    } catch (failure) {
      if (failure instanceof CommerceRequestError && failure.code === "DELIVERY_TIME_UNAVAILABLE") {
        setDeliveryTimeUnavailable(true);
      } else if (failure instanceof DOMException && failure.name === "TimeoutError") {
        setActionError(german ? "Die Verbindung hat zu lange gedauert. Prüfe den aktuellen Bestellstatus." : "The connection timed out. Check the current order status.");
        setRefresh(value => value + 1);
      } else {
        setActionError(failure instanceof Error ? failure.message : "The request could not be completed.");
      }
    } finally {
      actionInFlight.current = false;
      setBusy(false);
    }
  }

  const cancellable = order && ["received", "accepted"].includes(order.stage);
  const estimated = order && orderDeliveryTime(order);
  const dish = menu.find(item => item.id === order?.lines[0]?.id);
  const location = order?.stage === "out_for_delivery" ? order.courierLocation : undefined;
  const staleLocation = location && Date.now() - Date.parse(location.at) > 120_000;
  const nextStep = order && (nextSteps[order.paymentStatus] ?? nextSteps[order.stage]);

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
        {returnedFromPayment && <OpenPaymentApp reference={reference} outcome="return" german={german} />}

        {error && <div>
          <p role="alert">{error === "unavailable"
            ? (german ? "Diese Bestellung ist nicht verfügbar. Prüfe, ob du mit dem richtigen Konto angemeldet bist." : "This order is unavailable. Check that you’re signed in with the right account.")
            : order
              ? (german ? "Die Aktualisierung ist fehlgeschlagen. Du siehst den zuletzt geladenen Stand." : "Could not refresh the order. You’re seeing its last loaded status.")
              : (german ? "Die Bestellung konnte nicht geladen werden." : "Could not load the order.")}</p>
          {error === "connection" && currentSnapshot && <p>
            {german ? "Zuletzt aktualisiert" : "Last refreshed"}{" "}
            <time dateTime={currentSnapshot.checkedAt}>{fmt.dateTime(new Date(currentSnapshot.checkedAt), {
              dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Vienna",
            })}</time>
          </p>}
          {error === "unavailable" && <Link href={signInHref(returnedFromPayment ? pathname + "?payment=return" : pathname)}>{german ? "Anmelden" : "Sign in"}</Link>}
          <Button size="sm" variant="secondary" onPress={() => setRefresh(value => value + 1)}>
            {german ? "Erneut versuchen" : "Try again"}
          </Button>
        </div>}
        {!order && !error && <p role="status">{german ? "Bestellung wird geladen …" : "Loading order…"}</p>}
        {order && <>
          <section className="receipt-hero"><div><span className="receipt-payment">{order.paymentStatus === "paid" ? <Check/> : <ShoppingBag/>}{name(order.paymentStatus)}</span><h2 role="status">{name(order.stage)}</h2><time dateTime={order.date}>{fmt.dateTime(new Date(order.date), {dateStyle:"medium", timeZone:"Europe/Vienna"})}</time></div>{dish && <Image src={dish.image} width={140} height={140} alt=""/>}</section>
          {nextStep && <p role="status">{nextStep[german ? 1 : 0]}</p>}
          {estimated && ["received", "accepted", "preparing", "ready", "out_for_delivery"].includes(order.stage) && <p>{german ? "Voraussichtlich" : "Estimated delivery"} {fmt.dateTime(new Date(estimated), { timeZone: "Europe/Vienna", dateStyle: "medium", timeStyle: "short" })}</p>}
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
          {connectionUnavailable && (order.stage === "pending_payment" || (cancellable && cancel)) && <p>
            {german ? "Sobald der Bestellstatus wieder aktuell ist, kannst du fortfahren."
              : "You can continue once the order status has refreshed."}
          </p>}
          {order.stage === "pending_payment" && <>
            {deliveryTimeUnavailable ? <>
              <p role="alert">{german ? "Diese Lieferzeit ist nicht mehr verfügbar. Wähle im Warenkorb eine andere Zeit."
                : "This delivery time is no longer available. Choose another time from your basket."}</p>
              <Link href="/payment">{german ? "Zum Warenkorb" : "Back to basket"}</Link>
            </> : <>
            <p role="status">{order.paymentStatus === "failed"
              ? (german ? "Die Zahlung ist fehlgeschlagen. Du kannst sie erneut versuchen." : "The payment failed. You can try again.")
              : returnedFromPayment
                ? (german ? "Wir warten auf die Zahlungsbestätigung. Das Restaurant erhält deine Bestellung danach. Der Status aktualisiert sich automatisch." : "We’re waiting for payment confirmation. The restaurant receives your order after that. The status updates automatically.")
                : (german ? "Wenn du bereits bezahlt hast, warte hier auf die Bestätigung. Der Status aktualisiert sich automatisch." : "If you already paid, wait here for confirmation. The status updates automatically.")}</p>
            <Button isDisabled={busy || connectionUnavailable} onPress={() => {
              if (returnedFromPayment && order.paymentStatus !== "failed") void action("payment-status");
              else void action("payment");
            }}>{order.paymentStatus === "failed"
              ? (german ? "Zahlung erneut versuchen" : "Retry payment")
              : returnedFromPayment ? (german ? "Zahlungsstatus prüfen" : "Check payment status")
                : (german ? "Zahlung fortsetzen" : "Resume payment")}</Button>
            </>}
          </>}
          {cancellable && (cancel ? <><label>{german ? "Grund" : "Reason"}<Input value={reason} onChange={event => setReason(event.target.value)} /></label>
            <Button variant="danger" isDisabled={busy || connectionUnavailable} onPress={() => void action("cancel")}>{german ? "Bestellung stornieren" : "Cancel order"}</Button></>
            : <Link href={`/${path}/cancel${suffix}`}>{german ? "Stornieren" : "Cancel order"}</Link>)}
        </>}
      </Card.Content>
    </Card>
  </main>;
}
