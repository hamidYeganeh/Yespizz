"use client";
import { OpenPaymentApp } from "./open-payment-app";

import { signInHref } from "@/lib/sign-in-return";

import { offerCode, offerAmount, checkoutOfferDraft } from "./discount";
import type { StoredOrder } from "../orders/order-data";
import { addTransitionType, useEffect, useRef, useState, useSyncExternalStore, startTransition } from "react";
import { SlidingNumber } from "@animate-ui/react/primitives/texts/sliding-number";
import { Button, Card, Input } from "@heroui/react";
import {
  Icon as AppIcon,
  QrCode,
  CalendarDays,
  ShoppingBag,
  ShoppingBasket,
  PackageOpen,
  MapPin,
  Pencil,
  BadgePercent,
  CreditCard,
  Check,
  Plus,
  X,
} from "@repo/icons";
import Image from "next/image";
import { ButtonLink } from "../components/button-link";
import { useRouter } from "next/navigation";
import { useTranslations, useFormatter, useLocale } from "next-intl";
import { playUiSound } from "../ui-sounds";
import { PageTransition } from "../components/page-transition";
import { menu } from "../menu/[id]/catalog";
import { ScheduleOrder } from "../../components/ui/calendar-widget";
import { useProfileValue } from "../profile/profile-data";
import { previousAppPath } from "../components/back-link";
import { MenuCard } from "../menu/menu-card";
import { catalogImage, catalogUnitPrice, useLiveCatalogState } from "../menu/live-catalog";
import { DishOptions } from "../menu/[id]/customize";
import { RollingCounter } from "../components/rolling-counter";
import { maxBasketLines, maxLineQuantity } from "../../lib/basket-limits";
import { configuredBasketKey, readBasket, readConfiguredBasket, saveConfiguredBasket } from "./cart";
import "../profile/settings.css";
import { defaultCards, wallets, addressLine, AddressForm, SavedAddressRow } from "../profile/address-payment";
import { useAddresses } from "../profile/use-addresses";
import "../profile/settings.css";
import "./checkout.css";

import { useForm, Controller } from "react-hook-form";
import { z } from "zod";
import { zodResolver } from "@hookform/resolvers/zod";
import { commerceApi, CommerceRequestError } from "@/lib/commerce-client";
import { useCartSync } from "./use-cart-sync";

type CheckoutQuote = { total: number; subtotal: number; discount: number; deliveryFee: number; tax?: number; etaMinutes: number; revision: string;
  lines: { id: string; name: string; quantity: number; unitPrice: number; size?: string; toppings: string[]; removed: string[]; baseAllergens?: string[] }[] };

type Screen = "items" | "delivery" | "address" | "payment" | "done";
type Receipt = {
  approved: boolean;
  reference: string;
  date: Date;
  subtotal: number;
  discount: number;
  total: number;
};

const empty = () => "";
const snapshot = () => localStorage.getItem("yespiz-basket") ?? "{}";
const configuredSnapshot = () => localStorage.getItem(configuredBasketKey) ?? "[]";
function subscribe(update: () => void) {
  window.addEventListener("storage", update);
  return () => window.removeEventListener("storage", update);
}

function PaymentAmount({
  value,
  reserve,
  currency,
}: {
  value: number;
  reserve: number;
  currency: Intl.NumberFormat;
}) {
  const parts = currency.formatToParts(value);
  const group = currency
    .formatToParts(10000)
    .find((part) => part.type === "group")?.value;
  return (
    <span className="payment-number">
      <span className="payment-number-space" aria-hidden="true">
        {currency.format(reserve)}
      </span>
      <span className="payment-number-value" aria-hidden="true">
        {parts.map((part, i) => {
          if (
            part.type === "integer" &&
            !parts.slice(0, i).some((previous) => previous.type === "integer")
          ) {
            return (
              <SlidingNumber
                key="digits"
                number={value}
                decimalPlaces={
                  parts.find((p) => p.type === "fraction")?.value.length ?? 0
                }
                decimalSeparator={
                  parts.find((p) => p.type === "decimal")?.value
                }
                thousandSeparator={group}
              />
            );
          }
          return part.type === "currency" || part.type === "literal"
            ? part.value
            : null;
        })}
      </span>
      <span className="sr-only">{currency.format(value)}</span>
    </span>
  );
}



export function PaymentFlow() {
  const t = useTranslations("Application.checkout");
  const dish = useTranslations("Application.menu");
  const format = useFormatter();
  const locale = useLocale();
  const german = locale.startsWith("de");
  const online = process.env.NEXT_PUBLIC_YESPIZ_OFFLINE !== "1";
  const [disconnected, setDisconnected] = useState(false);
  useCartSync(online);
  const currency = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
  const money = (value: number, reserve = value) => (
    <PaymentAmount value={value} reserve={reserve} currency={currency} />
  );
  const router = useRouter();
  const stored = useSyncExternalStore(subscribe, snapshot, empty);
  const configuredStored = useSyncExternalStore(subscribe, configuredSnapshot, empty);
  const configured = online && configuredStored ? readConfiguredBasket() : [];
  const basket = stored ? readBasket() : {};
  const entries = menu.filter((item) => basket[item.id]);
  const { items: liveMenu, failed: menuFailed, retry: retryMenu } = useLiveCatalogState(true);
  const [editingLine, setEditingLine] = useState("");
  const catalogById = new Map(liveMenu?.map(item => [item.id, item]));
  const blockedItems = liveMenu ? entries.filter(item => !catalogById.get(item.id)?.available) : [];
  const blockedLines = liveMenu ? configured.filter(line => {
    const item = catalogById.get(line.id);
    return !item?.available || (line.size && !item.sizes.some(option => option.id === line.size)) ||
      line.toppings.some(id => !item.addOns.some(option => option.id === id)) ||
      line.removed.some(ingredient => !item.removable.includes(ingredient));
  }) : [];
  const hasUnavailableItems = blockedItems.length > 0 || blockedLines.length > 0;
  const [screen, setScreen] = useState<Screen>("items");
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const previousScreen = useRef(screen);
  useEffect(() => {
    if (previousScreen.current === screen) return;
    previousScreen.current = screen;
    stepHeading.current?.focus({ preventScroll: true });
  }, [screen]);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const settings = useTranslations("Application.settings");
  const { items: addresses, save: saveAddress } = useAddresses();
  const [addingAddress, setAddingAddress] = useState(false);
  const [selectedId, saveId] = useProfileValue("delivery-address-id", "");
  const address = addresses.find(entry => entry.id === selectedId) ?? addresses[0];
  const addressForm = useForm({
    defaultValues: { id: "" },
    resolver: zodResolver(z.object({ id: z.string().refine(id => addresses.some(entry => entry.id === id), t("selectAddress")) })),
  });
  const [cards] = useProfileValue("cards",defaultCards);
  const [method, selectMethod] = useState("");
  const methods = [...cards.map(n => "•••• "+n), ...wallets];
  const paymentMethod = methods.includes(method) ? method : methods[0];
  const [code, setCode] = useState("");
  const offerForm = useForm({
    defaultValues: { code: "" },
    resolver: zodResolver(z.object({ code: z.string().trim().max(80).refine(value => online || !value || value === offerCode, t("invalid")) })),
  });
  const [orders, saveOrders] = useProfileValue<StoredOrder[]>("orders", []);
  const sheet = useRef<HTMLDialogElement>(null);
  const count = entries.reduce((sum, item) => sum + basket[item.id]!, 0) + configured.reduce((sum, item) => sum + item.quantity, 0);
  const subtotal = entries.reduce(
    (sum, item) => sum + basket[item.id]! * ((catalogById.get(item.id)?.price ?? item.price * 100) / 100),
    0,
  ) + configured.reduce((sum, line) => sum + displayUnitPrice(line) * line.quantity / 100, 0);

  function displayUnitPrice(line: (typeof configured)[number]) {
    const item = catalogById.get(line.id);
    return item?.available && !blockedLines.includes(line) ? catalogUnitPrice(item, line.size, line.toppings) : line.unitPrice;
  }

  function basketAllergens(allergens?: string[], customized = false) {
    return <p className="basket-allergens">
      <strong>{customized ? (german ? "Allergene des Grundprodukts" : "Base item allergens") : (german ? "Allergene" : "Allergens")}</strong>{" · "}
      {allergens?.length ? allergens.join(", ") : (german ? "Keine Angaben verfügbar." : "Information unavailable.")}
      {(customized || !allergens?.length) && <> {german ? "Frage vor der Bestellung beim Restaurant nach." : "Ask the restaurant before ordering."}</>}
    </p>;
  }
  const [scheduledAt, setScheduledAt] = useProfileValue("checkout-scheduled-at", "");
  const discount = code ? Math.min(offerAmount, subtotal) : 0;
  const total = subtotal - discount;

  const { reset: resetOffer } = offerForm;
  useEffect(() => {
    if (!stored || !count) return;
    if (!history.state?.yespizOfferPicker && !new URLSearchParams(location.search).has("offerSheet")) return;
    const draft = sessionStorage.getItem(checkoutOfferDraft);
    if (draft === null) return;
    const applied = sessionStorage.getItem(checkoutOfferDraft + "-applied");
    setCode(applied && (online || applied === offerCode) ? applied : "");
    resetOffer({code:draft});
    setScreen("payment");
  }, [stored, count, resetOffer, online]);

  useEffect(() => {
    if (screen !== "payment" || !sheet.current || sessionStorage.getItem(checkoutOfferDraft) === null) return;
    sheet.current.showModal();
    sessionStorage.removeItem(checkoutOfferDraft);
    sessionStorage.removeItem(checkoutOfferDraft + "-applied");
    const url = new URL(location.href);
    url.searchParams.delete("offerSheet");
    history.replaceState({...history.state, yespizOfferPicker:false}, "", url);
  }, [screen, stored]);

  function show(next: Screen, backward = false) {
    startTransition(() => {
      addTransitionType(backward ? "nav-back" : "slide");
      setScreen(next);
    });
    window.scrollTo(0, 0);
  }
  function back() {
    if (screen === "done" && !receipt?.approved) {
      const url = new URL(window.location.href);
      url.searchParams.delete("payment");
      window.history.replaceState(window.history.state, "", url);
      show("payment", true);
    } else if (screen === "address") show("delivery", true);
    else if (screen === "payment") show("delivery", true);
    else if (screen === "delivery") show("items", true);
    else if (screen === "done") router.replace("/orders");
    else {
      const previous = previousAppPath();
      if (previous && (["/", "/orders", "/menu"].includes(previous) || menu.some(item => previous === "/menu/" + item.id))) router.back();
      else router.replace("/menu");
    }
  }
  const [shops, setShops] = useState<{ owner: string; name: string; accepting: boolean; paymentsAvailable: boolean; demoPayment?: boolean }[]>([]);
  const [shopsStatus, setShopsStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [shopsAttempt, setShopsAttempt] = useState(0);
  const owner = shops[0]?.owner;
  const demoPayment = shops[0]?.demoPayment;
  const [slots, setSlots] = useState<string[]>([]);
  const [slotStatus, setSlotStatus] = useState<"loading" | "ready" | "failed">("loading");
  const postalCode = address?.postalCode;
  const [availabilityAttempt, setAvailabilityAttempt] = useState(0);
  const [deliveryCheck, setDeliveryCheck] = useState<{
    key: string;
    result: { minimum: number; fee: number; etaMinutes: number } | { error: string };
  } | null>(null);
  const deliveryKey = screen === "delivery" && online && owner && address
    ? JSON.stringify({ owner, address, scheduledAt }) : "";
  const deliveryResult = deliveryCheck?.key === deliveryKey ? deliveryCheck.result : null;
  const unavailableSlot = Boolean(scheduledAt && slotStatus === "ready" && !slots.includes(scheduledAt));
  const chooseDeliveryTime = german ? "Diese Lieferzeit ist nicht mehr verfügbar. Wähle eine andere Zeit."
    : "This delivery time is no longer available. Choose another time.";
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [contact, setContact] = useState({ name: "", email: "", phone: "" });
  const [confirmedQuote, setConfirmedQuote] = useState<{ key: string; price: CheckoutQuote } | null>(null);
  const requestRef = useRef({ key: "", reference: "" });
  const inFlight = useRef(false);
  const [resume, setResume] = useState("");
  const [returnedWithoutPayment, setReturnedWithoutPayment] = useState(false);
  const orderInput = { owner, address, scheduledAt, code, items: [
    ...entries.map(item => ({ id: item.id, quantity: basket[item.id] })),
    ...configured.map(({ id, quantity, size, toppings, removed }) => ({ id, quantity, size, toppings, removed })),
  ] };
  const basketOverLimit = online && (orderInput.items.length > maxBasketLines || orderInput.items.some(item => (item.quantity ?? 0) > maxLineQuantity));
  const quoteKey = JSON.stringify(orderInput);
  const currentQuote = confirmedQuote?.key === quoteKey ? confirmedQuote.price : null;
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const url = new URL(window.location.href);
    const params = url.searchParams;
    const reference = params.get("resume") ?? "";
    setResume(/^FIT[0-9a-f-]{36}$/i.test(reference) ? reference : "");
    setReturnedWithoutPayment(params.get("payment") === "cancelled");
    commerceApi<typeof contact & { contactPhone?: string }>("me", "GET", undefined,
      AbortSignal.any([controller.signal, AbortSignal.timeout(8000)])).then(data => {
      if (controller.signal.aborted) return;
      setContact(previous => ({ name: previous.name || data.name || "", email: previous.email || data.email || "", phone: previous.phone || data.contactPhone || "" }));
      if (params.get("continue") === "delivery" && !reference) {
        setScreen(current => current === "items" ? "delivery" : current);
        const currentUrl = new URL(window.location.href);
        currentUrl.searchParams.delete("continue");
        window.history.replaceState(window.history.state, "", currentUrl.pathname + currentUrl.search);
      }
    }).catch(() => {});
    return () => controller.abort();
  }, [online]);
  useEffect(() => {
    if (!online || !/^FIT[0-9a-f-]{36}$/i.test(resume)) return;
    const controller = new AbortController();
    let checking = false;
    let resolved = false;
    async function checkResumedOrder() {
      if (resolved || checking || !navigator.onLine || document.visibilityState !== "visible") return;
      checking = true;
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
        const path = `orders/${encodeURIComponent(resume)}`;
        const order = await commerceApi<{ paymentStatus: string; stage: string }>(`${path}/tracking`, "GET", undefined, signal);
        if (!controller.signal.aborted && (order?.paymentStatus === "paid" || ["cancelled", "rejected"].includes(order?.stage))) {
          resolved = true;
          router.replace(`/${path}`);
        }
      } catch {
        // Keep the manual status link available when the order cannot be read.
      } finally {
        checking = false;
      }
    }
    void checkResumedOrder();
    const timer = setInterval(checkResumedOrder, 7000);
    document.addEventListener("visibilitychange", checkResumedOrder);
    window.addEventListener("online", checkResumedOrder);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", checkResumedOrder);
      window.removeEventListener("online", checkResumedOrder);
    };
  }, [online, resume, router]);
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
    commerceApi<typeof shops>("restaurants", "GET", undefined, signal).then(data => {
      if (controller.signal.aborted) return;
      setShops(data.filter(shop => shop.accepting));
      setShopsStatus("ready");
    }).catch(() => { if (!controller.signal.aborted) setShopsStatus("failed"); });
    return () => controller.abort();
  }, [online, shopsAttempt]);
  useEffect(() => {
    if (!owner || !postalCode || screen !== "delivery") return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
    setSlots([]);
    setSlotStatus("loading");
    commerceApi<string[]>(`restaurants/${encodeURIComponent(owner)}/delivery-slots?postalCode=${encodeURIComponent(postalCode)}`, "GET", undefined, signal)
      .then(data => {
        if (controller.signal.aborted) return;
        setSlots(data);
        setSlotStatus("ready");
      }).catch(() => { if (!controller.signal.aborted) setSlotStatus("failed"); });
    return () => controller.abort();
  }, [owner, postalCode, screen, availabilityAttempt]);
  useEffect(() => {
    if (!deliveryKey) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
    commerceApi<{ minimum: number; fee: number; etaMinutes: number }>("delivery/availability", "POST", JSON.parse(deliveryKey), signal)
      .then(result => { if (!controller.signal.aborted) setDeliveryCheck({ key: deliveryKey, result }); })
      .catch(failure => {
        if (!controller.signal.aborted) setDeliveryCheck({ key: deliveryKey, result: {
          error: failure instanceof CommerceRequestError && failure.code === "DELIVERY_TIME_UNAVAILABLE"
            ? chooseDeliveryTime : failure instanceof CommerceRequestError ? failure.message
              : german ? "Lieferung konnte nicht geprüft werden. Versuche es erneut." : "Could not check delivery. Try again.",
        } });
      });
    return () => controller.abort();
  }, [deliveryKey, availabilityAttempt, chooseDeliveryTime, german]);

  useEffect(() => {
    if (!online) return;
    const disconnect = () => setDisconnected(true);
    const reconnect = () => {
      setDisconnected(false);
      setShopsAttempt(attempt => attempt + 1);
      setAvailabilityAttempt(attempt => attempt + 1);
    };
    if (!navigator.onLine) disconnect();
    window.addEventListener("offline", disconnect);
    window.addEventListener("online", reconnect);
    return () => {
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("online", reconnect);
    };
  }, [online]);

  async function handleOnline(work: () => Promise<void>) {
    if (inFlight.current) return;
    if (online && !navigator.onLine) {
      setDisconnected(true);
      return;
    }
    inFlight.current = true;
    setPending(true);
    setError("");
    try { await work(); }
    catch (failure) {
      if (failure instanceof CommerceRequestError && failure.status === 401) {
        router.push(signInHref(window.location.pathname + window.location.search));
        return;
      }
      if (failure instanceof CommerceRequestError && failure.code === "DELIVERY_TIME_UNAVAILABLE") {
        dismissPaymentResume();
        setConfirmedQuote(null);
        setAvailabilityAttempt(attempt => attempt + 1);
        show("delivery", true);
        setError(chooseDeliveryTime);
        return;
      }
      if (failure instanceof DOMException && failure.name === "TimeoutError") {
        setError(german ? "Die Verbindung hat zu lange gedauert. Bitte versuche es erneut." : "The connection timed out. Please try again.");
        return;
      }
      setError(failure instanceof Error ? failure.message : "Checkout is unavailable.");
    }
    finally { inFlight.current = false; setPending(false); }
  }

  async function requireCheckoutSession(destination: string) {
    const session = await fetch("/api/v1/auth/session", { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (session.status === 401) {
      router.push(signInHref(destination));
      return false;
    }
    if (!session.ok) throw new Error(german ? "Anmeldung derzeit nicht verfügbar." : "Sign-in is temporarily unavailable.");
    return true;
  }

  async function pay(reference: string) {
    const returnUrl = new URL(window.location.href);
    returnUrl.searchParams.set("resume", reference);
    window.history.replaceState(window.history.state, "", returnUrl.pathname + returnUrl.search);
    setResume(reference);
    if (!(await requireCheckoutSession(returnUrl.pathname + returnUrl.search))) return;
    const result = await commerceApi<{ url: string | null }>(`orders/${encodeURIComponent(reference)}/payment`, "POST", {}, AbortSignal.timeout(20_000));
    if (result?.url !== null && (typeof result?.url !== "string" || !result.url.trim())) {
      throw new Error(german ? "Die Zahlungsantwort war unvollständig. Versuche es mit derselben Bestellung erneut." :
        "The payment response was incomplete. Try again with the same order.");
    }
    if (result.url === null) {
      router.push(`/orders/${encodeURIComponent(reference)}`);
      return;
    }
    const destination = new URL(result.url, window.location.origin);
    if (destination.origin === window.location.origin) {
      router.push(destination.pathname + destination.search);
    } else {
      window.location.assign(destination.href);
    }
  }

  function dismissPaymentResume() {
    const url = new URL(window.location.href);
    url.searchParams.delete("resume");
    url.searchParams.delete("payment");
    window.history.replaceState(window.history.state, "", url);
    setResume("");
    setReturnedWithoutPayment(false);
  }

  async function advance() {
    if (pending) return;
    if (online && (hasUnavailableItems || basketOverLimit)) {
      if (screen !== "items") show("items", true);
      return;
    }
    if (screen === "items") {
      if (!online) { show("delivery"); return; }
      await handleOnline(async () => {
        const destination = new URL(window.location.href);
        destination.searchParams.set("continue", "delivery");
        if (await requireCheckoutSession(destination.pathname + destination.search)) show("delivery");
      });
      return;
    }
    if (online && address && (screen === "delivery" || screen === "payment")) {
      await handleOnline(async () => {
        if (!currentQuote || screen === "delivery") {
          const price = await commerceApi<CheckoutQuote>("checkout/quote", "POST", orderInput, AbortSignal.timeout(10_000));
          setConfirmedQuote({ key: quoteKey, price });
          if (screen === "delivery") show("payment");
          return;
        }
        if (!contact.name.trim() || !/^\S+@\S+\.\S+$/.test(contact.email.trim()) || contact.phone.trim().length < 5) {
          throw new Error(german ? "Bitte Name, E-Mail und Telefonnummer eingeben." : "Enter your name, email and phone number.");
        }
        const identity = JSON.stringify([quoteKey, contact, currentQuote.total, currentQuote.revision]);
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
        const key = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
        if (requestRef.current.key !== key) {
          const previous = sessionStorage.getItem(`yespizz-open-checkout-${key}`);
          requestRef.current = { key, reference: previous || "FIT" + crypto.randomUUID() };
          sessionStorage.setItem(`yespizz-open-checkout-${key}`, requestRef.current.reference);
        }
        const { reference } = requestRef.current;
        try {
          await commerceApi("orders", "POST", { ...orderInput, ...contact, reference, expectedTotal: currentQuote.total, expectedQuote: currentQuote.revision }, AbortSignal.timeout(15_000));
        }
        catch (failure) {
          if (failure instanceof CommerceRequestError && failure.code === "CHECKOUT_TOTAL_CHANGED") {
            setConfirmedQuote(null);
            throw new Error(german ? "Der Gesamtbetrag hat sich geändert. Prüfe den neuen Preis vor der Zahlung." :
              "The total changed. Review the new price before paying.");
          }
          if (failure instanceof CommerceRequestError && failure.code === "CHECKOUT_QUOTE_CHANGED") {
            setConfirmedQuote(null);
            throw new Error(german ? "Details deiner Bestellung haben sich geändert. Prüfe sie vor der Zahlung."
              : "Your order details changed. Review them again before paying.");
          }
          if (!(failure instanceof CommerceRequestError) || failure.status >= 500) {
            throw new Error(german ? "Die Bestellung konnte nicht bestätigt werden. Versuche es erneut, um dieselbe Bestellung fortzusetzen." :
              "Could not confirm the order. Try again to continue with the same order.");
          }
          if (failure.status !== 401) setConfirmedQuote(null);
          throw failure;
        }
        sessionStorage.setItem(`yespizz-checkout-${reference}`, JSON.stringify([stored, configuredStored]));
        sessionStorage.setItem(`yespizz-checkout-key-${reference}`, key);
        await pay(reference);
      });
      return;
    }
    if (screen === "delivery" && address) show("payment");
    if (screen === "payment" && address) {
      if (scheduledAt && Date.parse(scheduledAt) <= Date.now()) { show("delivery"); return; }
      // The demo can exercise a declined payment without consuming the basket.
      let approved =
        new URLSearchParams(window.location.search).get("payment") !==
        "declined";
      const reference = requestRef.current.reference ||= "FIT" + crypto.randomUUID();
      if (approved) {
        try {
          saveOrders([{ point: address.point, paymentMethod, scheduledAt: scheduledAt || undefined, reference, date: new Date().toISOString(), total, address: addressLine(address), items: { ...basket } }, ...orders]);
          setScheduledAt("");
          localStorage.removeItem("yespiz-basket");
          window.dispatchEvent(new Event("storage"));
        } catch {
          approved = false;
        }
      }
      setPending(false);
      playUiSound(approved ? "confirmed" : "select");
      setReceipt({
        approved,
        reference,
        date: new Date(),
        subtotal,
        discount,
        total,
      });
      show("done");
    }
  }
  return (
    <PageTransition pageKey={screen} effect="slide">
      <main className="checkout">
        {disconnected && <p role="status">{german
          ? "Keine Internetverbindung. Dein Warenkorb bleibt gespeichert. Verbinde dich erneut, um fortzufahren."
          : "You’re offline. Your basket is saved. Reconnect to continue."}</p>}
        {error && !(screen === "delivery" && unavailableSlot && error === chooseDeliveryTime) && <p role="alert">{error}</p>}
        {resume && <Card className="checkout-card">
          {returnedWithoutPayment && <OpenPaymentApp reference={resume} outcome="cancelled" german={german} />}
          <p role="status">{returnedWithoutPayment
            ? (german ? "Du hast die Zahlungsseite verlassen. Prüfe den Bestellstatus oder setze die Zahlung fort."
              : "You left the payment page. Check your order status or resume payment.")
            : (german ? "Prüfe den Status deiner Bestellung oder setze die Zahlung fort."
              : "Check your order status or resume payment.")}</p>
          <Button onPress={() => void handleOnline(() => pay(resume))} isDisabled={pending || disconnected}>{german ? "Zahlung fortsetzen" : "Resume payment"}</Button>
          <ButtonLink href={`/orders/${encodeURIComponent(resume)}`}>{german ? "Bestellstatus prüfen" : "Check order status"}</ButtonLink>
          <Button variant="outline" onPress={dismissPaymentResume}>{german ? "Schließen" : "Dismiss"}</Button>
        </Card>}
        <header aria-busy={pending}>
          <Button
            isIconOnly size="lg"
            variant="secondary"
            aria-label={t("back")}
            onPress={back}
          >
            <AppIcon name="chevron-left" />
          </Button>
          <h1 ref={stepHeading} tabIndex={-1}>
            {screen === "done"
              ? t("details")
              : screen === "address"
                ? t("selectAddress")
                : screen === "delivery"
                  ? (german ? "Lieferung" : "Delivery")
                  : screen === "payment"
                    ? t("payment")
                    : t("title")}
          </h1>
        </header>
        {screen === "done" && receipt ? (
          <Card
            className="payment-receipt"
            data-result={receipt.approved ? "success" : "failure"}
          >
            <Card.Header className="receipt-heading">
              <div className="receipt-scene" aria-hidden="true">
                <span className="receipt-window" />
                <span className="receipt-table" />
                <span className="receipt-seal">
                  {receipt.approved ? <Check /> : <X />}
                </span>
              </div>
              <h2 role="status">
                {t(receipt.approved ? "registered" : "failed")}
              </h2>
            </Card.Header>
            <Card.Content className="receipt-content">
              <dl>
                {(
                  [
                    [QrCode, t("trackingCode"), receipt.reference],
                    [
                      CalendarDays,
                      t("paymentDate"),
                      format.dateTime(receipt.date, {
                        year: "numeric",
                        month: "2-digit",
                        day: "2-digit",
                      }),
                    ],
                    [ShoppingBag, t("amount"), money(receipt.subtotal)],
                    [BadgePercent, t("discount"), money(receipt.discount)],
                    [ShoppingBasket, t("total"), money(receipt.total)],
                  ] as const
                ).map(([Icon, label, value]) => (
                  <div key={label}>
                    <dt>
                      <Icon aria-hidden="true" />
                      {label}
                    </dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </Card.Content>
            <Button onPress={receipt.approved ? () => router.replace("/orders") : back}>{t(receipt.approved ? "viewOrders" : "back")}</Button>
          </Card>
        ) : !count ? (
          <div className="list-empty" aria-live="polite">{stored && <img src="/empty/basket.webp" alt="" />}
            {stored && dish("empty")}{" "}
            {stored && <ButtonLink href="/menu">{t("menu")}</ButtonLink>}
          </div>
        ) : (
          <>
            {(screen === "items" || screen === "delivery") && (
              <Card className="checkout-summary">
                <h2>
                  <PackageOpen />
                  {t("summary")}
                  <b>
                    <span aria-hidden="true"><SlidingNumber number={count} /></span>
                    <span className="sr-only">{format.number(count)}</span>
                  </b>
                </h2>
                <dl>
                  {[
                    [t("amount"), subtotal],
                    ...(discount ? [[t("discount"), discount]] : []),
                    [t("total"), total],
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>
                        {money(
                          Number(value),
                          label === t("total")
                            ? subtotal
                            : Number(value),
                        )}
                      </dd>
                    </div>
                  ))}
                </dl>
              </Card>
            )}
            {screen === "items" && basketOverLimit && <p role="alert">{german ? `Maximal ${maxBasketLines} Positionen und ${maxLineQuantity} Stück pro Position. Passe deinen Warenkorb an.` : `Adjust your basket to at most ${maxBasketLines} lines and ${maxLineQuantity} items per line.`}</p>}
            {screen === "items" && online && hasUnavailableItems && <Card className="checkout-card">
              <Card.Content>
                <h2>{german ? "Nicht mehr verfügbar" : "No longer available"}</h2>
                <p role="status">{german ? "Entferne nicht verfügbare Artikel oder stelle sie neu zusammen." : "Remove unavailable items or choose their options again."}</p>
                <ul>
                  {blockedItems.map(item => <li key={item.id}>
                    <Button variant="secondary" onPress={() => {
                      const next = readBasket();
                      delete next[item.id];
                      localStorage.setItem("yespiz-basket", JSON.stringify(next));
                      window.dispatchEvent(new Event("storage"));
                    }}>{german ? "Entfernen" : "Remove"} · {dish(item.key)}</Button>
                  </li>)}
                  {blockedLines.map(line => <li key={line.key}>
                    <Button variant="secondary" onPress={() => saveConfiguredBasket(readConfiguredBasket().filter(item => item.key !== line.key))}>
                      {german ? "Entfernen" : "Remove"} · {line.name}{line.size && ` · ${line.size}`}
                    </Button>
                    {catalogById.get(line.id)?.available && <ButtonLink href={`/menu/${encodeURIComponent(line.id)}`}>
                      {german ? "Optionen ansehen" : "View options"} · {line.name}
                    </ButtonLink>}
                  </li>)}
                </ul>
              </Card.Content>
            </Card>}
            {screen === "items" &&
              entries.map((item) => {
                const liveItem = catalogById.get(item.id);
                const name = liveItem?.name ?? dish(item.key);
                return <MenuCard key={item.id} item={liveItem ? { ...item, image: catalogImage(liveItem) ?? item.image, price: liveItem.price / 100 } : item} liveName={name} basket={{ quantity:basket[item.id]!, details: online ? basketAllergens(liveItem?.allergens) : undefined, controls:(
                  <RollingCounter max={online ? maxLineQuantity : undefined} start={basket[item.id]} value={basket[item.id]} label={dish("quantity")+" · "+name} lessLabel={dish("decrease")} moreLabel={dish("increase")} onChange={quantity => {
                    const next = readBasket();
                    if (quantity) next[item.id] = quantity;
                    else delete next[item.id];
                    localStorage.setItem("yespiz-basket", JSON.stringify(next));
                    window.dispatchEvent(new Event("storage"));
                  }} />
                )}} />;
              })}
            {screen === "items" && configured.map(line => {
              const item = catalogById.get(line.id);
              const name = item?.name ?? line.name;
              const image = item && catalogImage(item);
              const options = [line.size, ...line.toppings.map(id => `+${item?.addOns.find(option => option.id === id)?.name ?? id}`),
                ...line.removed.map(ingredient => `−${ingredient}`)].filter(Boolean);
              return <Card key={line.key} className="checkout-card"><Card.Content>
              <div className="configured-basket-heading">
                {image && <Image src={image} width={72} height={72} alt="" />}
                <div className="basket-product-copy">
                  <ButtonLink href={`/menu/${encodeURIComponent(line.id)}`}>{name}</ButtonLink>
                  {options.length > 0 && <p>{options.join(" · ")}</p>}
                </div>
              </div>
              {online && basketAllergens(item?.allergens, options.length > 0)}
              {item?.available && <Button size="sm" variant="secondary" aria-expanded={editingLine === line.key}
                onPress={() => setEditingLine(editingLine === line.key ? "" : line.key)}>
                {editingLine === line.key ? (german ? "Bearbeitung schließen" : "Close editor") : (german ? "Optionen bearbeiten" : "Edit options")}
              </Button>}
              {item?.available && editingLine === line.key && <DishOptions item={item} editing={line} standalone={false}
                connectionFailed={menuFailed} retry={retryMenu} onDone={() => setEditingLine("")}/>}
              <div className="basket-product-actions"><strong>{money(displayUnitPrice(line) / 100)}</strong>
              <RollingCounter max={online ? maxLineQuantity : undefined} start={line.quantity} value={line.quantity} label={`${dish("quantity")} · ${name}`} lessLabel={dish("decrease")} moreLabel={dish("increase")} onChange={quantity => {
                saveConfiguredBasket(readConfiguredBasket().flatMap(item => item.key !== line.key ? [item] : quantity ? [{ ...item, quantity }] : []));
              }} />
              </div>
            </Card.Content></Card>;
            })}
            {screen === "delivery" && (
              <Card className="checkout-card">
                <h2>
                  <MapPin />
                  {t("location")}
                  {address && <Button
                    variant="outline" size="sm"
                    onPress={() => {
                      addressForm.reset({ id: address?.id ?? "" });
                      show("address");
                    }}
                  >
                    {t("edit")} <Pencil />
                  </Button>}
                </h2>
                {address ? <div className="checkout-panel"><b>{address.name}</b><p>{addressLine(address)}</p></div> : (
                  <div className="checkout-address-empty">
                    <img className="empty-art" src="/empty/address.webp" alt="" /><strong>{settings("emptyAddress")}</strong>
                    <p>{settings("addressHint")}</p>
                    <Button variant="secondary" onPress={() => setAddingAddress(true)}><Plus />{settings("addAddress")}</Button>
                  </div>
                )}
              </Card>
            )}
            {screen === "delivery" && online && <Card className="checkout-card">
              {shopsStatus === "loading" && <p role="status">{german ? "Restaurants werden geladen …" : "Loading restaurants…"}</p>}
              {shopsStatus === "failed" && <div>
                <p role="alert">{german ? "Restaurants konnten nicht geladen werden." : "Could not load restaurants."}</p>
                <Button size="sm" variant="secondary" onPress={() => {
                  setShopsStatus("loading");
                  setShopsAttempt(attempt => attempt + 1);
                }}>{german ? "Erneut versuchen" : "Try again"}</Button>
              </div>}
              {shopsStatus === "ready" && !shops.length && <p role="status">{german ? "Derzeit nimmt kein Restaurant Bestellungen an." : "No restaurants are accepting orders yet."}</p>}
              {owner && !shops.find(shop => shop.owner === owner)?.paymentsAvailable && <p>{german ? "Online-Zahlungen sind derzeit nicht verfügbar." : "Online payments are currently unavailable."}</p>}
              <label>{german ? "Lieferzeit" : "Delivery time"}<select className="block w-full rounded-xl bg-surface-secondary p-3" value={scheduledAt} aria-invalid={unavailableSlot} aria-describedby={unavailableSlot ? "checkout-delivery-time-error" : undefined} onChange={event => {
                setScheduledAt(event.target.value);
                if (error === chooseDeliveryTime) setError("");
              }}>
                <option value="">{german ? "So bald wie möglich" : "As soon as possible"}</option>
                {scheduledAt && Number.isFinite(Date.parse(scheduledAt)) && !slots.includes(scheduledAt) && <option value={scheduledAt} disabled>
                  {format.dateTime(new Date(scheduledAt), { timeZone: "Europe/Vienna", dateStyle: "short", timeStyle: "short" })}
                  {slotStatus === "ready" && (german ? " · nicht verfügbar" : " · unavailable")}
                </option>}
                {slots.map(slot => <option key={slot} value={slot}>{format.dateTime(new Date(slot), { timeZone: "Europe/Vienna", dateStyle: "short", timeStyle: "short" })}</option>)}
              </select></label>
              {owner && postalCode && slotStatus === "loading" && <p role="status">{german ? "Lieferzeiten werden geladen …" : "Loading delivery times…"}</p>}
              {owner && postalCode && slotStatus === "failed" && <p role="alert">
                {german ? "Lieferzeiten konnten nicht geladen werden." : "Could not load delivery times."}{" "}
                <Button size="sm" variant="secondary" onPress={() => setAvailabilityAttempt(attempt => attempt + 1)}>
                  {german ? "Erneut versuchen" : "Try again"}
                </Button>
              </p>}
              {deliveryKey && !deliveryResult && <p role="status">{german ? "Lieferung wird geprüft …" : "Checking delivery…"}</p>}
              {unavailableSlot && <p id="checkout-delivery-time-error" role="alert">{chooseDeliveryTime}</p>}
              {!unavailableSlot && deliveryResult && ("error" in deliveryResult ? <div>
                <p role="alert">{deliveryResult.error}</p>
                <Button size="sm" variant="secondary" onPress={() => {
                  setDeliveryCheck(null);
                  setAvailabilityAttempt(attempt => attempt + 1);
                }}>{german ? "Erneut prüfen" : "Check again"}</Button>
              </div> : <dl>
                <dt>{german ? "Liefergebühr" : "Delivery fee"}</dt><dd>{money(deliveryResult.fee / 100)}</dd>
                <dt>{german ? "Mindestbestellwert" : "Minimum order"}</dt><dd>{money(deliveryResult.minimum / 100)}</dd>
                <dt>{german ? "Voraussichtliche Lieferzeit" : "Estimated delivery"}</dt>
                <dd>{scheduledAt ? format.dateTime(new Date(scheduledAt), { timeZone: "Europe/Vienna", dateStyle: "short", timeStyle: "short" }) :
                  german ? `Ca. ${deliveryResult.etaMinutes} Minuten` : `About ${deliveryResult.etaMinutes} minutes`}</dd>
              </dl>)}
            </Card>}
            {screen === "delivery" && !online && <ScheduleOrder value={scheduledAt} onChange={setScheduledAt} />}
            {screen === "address" && (
              <form
                id="checkout-address"
                className="checkout-form"
                onSubmit={addressForm.handleSubmit(({ id }) => { saveId(id); show("delivery"); })}
              >
                <Controller control={addressForm.control} name="id" render={({ field }) => (
                  <div className="saved-address-list settings-list" role="group" aria-label={t("selectAddress")}>
                    {addresses.map(entry => <SavedAddressRow key={entry.id} item={entry}
                      selected={field.value === entry.id} onPress={() => field.onChange(entry.id)} />)}
                  </div>
                )} />
                <Button type="button" variant="secondary" onPress={() => setAddingAddress(true)}>{settings("addAddress")}</Button>
                {addressForm.formState.errors.id && <p role="alert">{addressForm.formState.errors.id.message}</p>}
              </form>
            )}
            {screen === "payment" && (
              <>
                {online && address && <Card className="checkout-card"><Card.Content>
                  <h2>{german ? "Bestellung prüfen" : "Review your order"}</h2>
                  <p>{addressLine(address)}</p>
                  <p>{scheduledAt ? format.dateTime(new Date(scheduledAt), { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Vienna" })
                    : currentQuote ? (german ? `Ca. ${currentQuote.etaMinutes} Minuten` : `About ${currentQuote.etaMinutes} minutes`)
                    : (german ? "So bald wie möglich" : "As soon as possible")}</p>
                  <Button size="sm" variant="secondary" onPress={() => show("delivery", true)}>
                    {german ? "Lieferung bearbeiten" : "Edit delivery"}
                  </Button>
                  {!currentQuote && <p role="status">{german
                    ? "Prüfe den Preis, um den Gesamtbetrag inklusive Liefergebühr zu sehen."
                    : "Review the price to see the total including delivery."}</p>}
                  {currentQuote && <>
                    <ul>{currentQuote.lines.map((line, index) => <li key={`${line.id}-${index}`}>
                      <strong>{line.quantity} × {line.name}</strong>{" · "}{currency.format(line.quantity * line.unitPrice / 100)}
                      {(line.size || line.toppings.length > 0 || line.removed.length > 0) && <p>
                        {[line.size, ...line.toppings.map(item => `+${item}`), ...line.removed.map(item => `−${item}`)].filter(Boolean).join(" · ")}
                      </p>}
                      {basketAllergens(line.baseAllergens, line.toppings.length > 0 || line.removed.length > 0)}
                    </li>)}</ul>
                    <dl>
                      <dt>{german ? "Zwischensumme" : "Subtotal"}</dt><dd>{currency.format(currentQuote.subtotal / 100)}</dd>
                      {currentQuote.discount > 0 && <><dt>{german ? "Rabatt" : "Discount"}</dt><dd>−{currency.format(currentQuote.discount / 100)}</dd></>}
                      <dt>{german ? "Liefergebühr" : "Delivery fee"}</dt><dd>{currency.format(currentQuote.deliveryFee / 100)}</dd>
                      {currentQuote.tax !== undefined && <><dt>{german ? "Enthaltene MwSt." : "Included VAT"}</dt><dd>{currency.format(currentQuote.tax / 100)}</dd></>}
                      <dt>{german ? "Gesamt" : "Total"}</dt><dd><strong>{currency.format(currentQuote.total / 100)}</strong></dd>
                    </dl>
                  </>}
                </Card.Content></Card>}
                <Card className="checkout-card">
                  <h2>
                    <BadgePercent />
                    {t("offers")}
                    {code && (
                      <span className="checkout-offer-code">
                        {code}
                        <Check aria-hidden="true" />
                      </span>
                    )}
                    <Button
                      size="sm"
                      onPress={() => {
                        offerForm.reset({ code });
                        sheet.current?.showModal();
                      }}
                    >
                      {t(code ? "edit" : "add")}
                      {code ? <Pencil /> : <Plus />}
                    </Button>
                  </h2>
                </Card>
                <Card className="checkout-card">
                  <h2>
                    <CreditCard />
                    {t("payment")}
                  </h2>
                  {online ? <fieldset className="checkout-form">
                    {demoPayment && <p>{german ? "Demo-Zahlung. Es wird kein Geld abgebucht." : "Demo payment. No money will be charged."}</p>}
                    <label>{german ? "Name" : "Full name"}<Input autoComplete="name" value={contact.name} onChange={e => setContact({ ...contact, name: e.target.value })} /></label>
                    <label>{german ? "E-Mail" : "Email"}<Input type="email" autoComplete="email" value={contact.email} onChange={e => setContact({ ...contact, email: e.target.value })} /></label>
                    <label>{german ? "Telefonnummer" : "Phone"}<Input type="tel" autoComplete="tel" value={contact.phone} onChange={e => setContact({ ...contact, phone: e.target.value })} /></label>
                  </fieldset> : <fieldset aria-label={t("payment")} className="grid gap-2">{methods.map(name =>
                    <label className="checkout-choice cursor-pointer" key={name}>
                      <input type="radio" name="paymentMethod" checked={paymentMethod === name} onChange={() => selectMethod(name)}/>{name}
                    </label>)}</fieldset>}
                </Card>
                <dialog
                  ref={sheet}
                  aria-labelledby="offer-heading"
                  className="offer-sheet"
                >
                  <form
                    onSubmit={offerForm.handleSubmit(values => { setCode(values.code); sheet.current?.close(); })}
                  >
                    <header>
                      <Button
                        isIconOnly
                        size="lg"
                        aria-label={t("close")}
                        onPress={() => sheet.current?.close()}
                      >
                        <X />
                      </Button>
                      <h2 id="offer-heading">{t("offers")}</h2>
                    </header>
                    <label>
                      {t("code")}
                      <Input
                        autoFocus
                        {...offerForm.register("code")}
                        aria-invalid={!!offerForm.formState.errors.code}
                        aria-describedby={offerForm.formState.errors.code ? "code-error" : undefined}
                        placeholder={t("code")}
                      />
                    </label>
                    {offerForm.formState.errors.code && <p id="code-error" role="alert">{offerForm.formState.errors.code.message}</p>}
                    <ButtonLink href="/profile/offers?from=checkout" transitionTypes={["slide"]} onNavigate={() => {
                      history.replaceState({...history.state, yespizOfferPicker:true}, "");
                      sessionStorage.setItem(checkoutOfferDraft, offerForm.getValues("code"));
                      sessionStorage.setItem(checkoutOfferDraft + "-applied", code);
                      sheet.current?.close();
                    }}>{t("browseOffers")}</ButtonLink>
                    <footer>
                      <Button
                        variant="outline"
                        onPress={() => sheet.current?.close()}
                      >
                        {t("continue")}
                      </Button>
                      <Button type="submit">{t("save")}</Button>
                    </footer>
                  </form>
                </dialog>
              </>
            )}
            {addingAddress && <Card className="checkout-card"><Card.Content>
              <h2>{settings("addAddress")}</h2>
              <AddressForm inSheet initial={{id:"",name:"",line:""}} onSave={draft => {
                const entry = {...draft, id: crypto.randomUUID()};
                void handleOnline(async () => {
                  await saveAddress(entry);
                  saveId(entry.id);
                  setAddingAddress(false);
                  show("delivery");
                });
              }} />
              <Button type="button" variant="secondary" onPress={() => setAddingAddress(false)}>{t("back")}</Button>
            </Card.Content></Card>}
            <footer className="checkout-bottom">
              {screen === "address" ? (
                <Button isDisabled={!addresses.length} type="submit" form="checkout-address">
                  {t("confirmAddress")}
                </Button>
              ) : (
                <>
                  <div>
                    <small>{online && !currentQuote ? (german ? "Geschätzter Warenkorbwert" : "Estimated basket amount") : dish("total")}</small>
                    <strong>{money(currentQuote ? currentQuote.total / 100 : total, subtotal)}</strong>
                  </div>
                  <Button isDisabled={pending || ((hasUnavailableItems || basketOverLimit) ? screen === "items" : screen === "delivery" && (!address || (online && (unavailableSlot || !deliveryResult || "error" in deliveryResult || !shops.find(shop => shop.owner === owner)?.paymentsAvailable))))} data-own-sound={screen === "payment" ? "" : undefined} onPress={advance}>
                    {(hasUnavailableItems || basketOverLimit) && screen !== "items" ? (german ? "Warenkorb prüfen" : "Review basket") :
                      screen === "payment" && online ? currentQuote ? demoPayment ? (german ? "Demo-Bestellung aufgeben" : "Place demo order") : (german ? "Zahlungspflichtig bestellen" : "Pay and place order") : (german ? "Preis prüfen" : "Review price") : t(screen === "payment" ? "confirmDemo" : "continue")}
                  </Button>
                </>
              )}
            </footer>
          </>
        )}
      </main>
    </PageTransition>
  );
}

