"use client";
import {CourierDispatch} from "./courier-dispatch";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button, Card, Input, TextArea } from "@heroui/react";
import { Inbox, CookingPot, Bike, PackageCheck, Store, Layers, MessagesSquare, Receipt, ChartColumn, Users, Pizza, MapPin } from "lucide-react";
import type { PublicOrder, Stage } from "./commerce-store";
import { paymentWaitMinutes, restaurantWaitMinutes } from "./order-attention.mjs";
import { orderStatusLabel } from "./order-status";
import { orderDeliveryTime } from "./order-delivery-time";

type Row = Record<string, unknown> & { id: string };
type StaffOrder = PublicOrder & { name: string; phone: string; courierId: string | null; receipt?: { sentAt?: string; providerMessageId?: string } | null };
type SalesReport = { from: string; through: string; daily: { day: string; orders: number; net: number; refunded: number }[] };
type TeamMember = { id: string; name: string; email: string; role: string; active: number };
const teamRoles = ["manager", "kitchen", "dispatch"];
const weekdays = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
type Weekday = typeof weekdays[number];
type OpeningHours = Partial<Record<Weekday, [string, string][]>>;
const blank = { accepting: false, minimum: 0, fee: 0, etaMinutes: 40, slotCapacity: 10, line: "", phone: "",
  opening: undefined as OpeningHours | undefined, closedDates: [] as string[], deliveryTaxRate: undefined as number | undefined };

function OpeningHoursFields({ opening, closedDates, t, lang }: Pick<typeof blank, "opening" | "closedDates"> & { t: (key: string) => string; lang: string }) {
  const fieldsId = useId();
  const [hours, setHours] = useState<OpeningHours>(opening ?? {});
  const [useWeeklyHours, setUseWeeklyHours] = useState(opening !== undefined);
  const [closures, setClosures] = useState(closedDates);
  return <details lang={lang}><summary>{t("Opening hours and closures (Vienna time)")}</summary>
    <input type="hidden" name="opening" value={JSON.stringify(useWeeklyHours ? hours : null)}/>
    <input type="hidden" name="closedDates" value={JSON.stringify(closures)}/>
    <label><input type="checkbox" checked={useWeeklyHours} onChange={event => setUseWeeklyHours(event.target.checked)}/> {t("Restrict ordering to weekly opening hours")}</label>
    {useWeeklyHours && weekdays.map((day, index) => {
      const periods = hours[day] ?? [];
      const setPeriods = (value: [string, string][]) => setHours(previous => ({ ...previous, [day]: value }));
      return <fieldset key={day}>
        <legend>{t(["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][index]!)}</legend>
        {periods.length === 0 && <p>{t("Closed")}</p>}
        {periods.map(([start, end], periodIndex) => <div className="commerce-fields" key={periodIndex}>
          <label>{t("Opens")}<input type="time" required value={start} onChange={event =>
            setPeriods(periods.map((pair, i) => i === periodIndex ? [event.target.value, end] : pair))}/></label>
          <label>{t("Closes")}<input type="time" required value={end} onChange={event =>
            setPeriods(periods.map((pair, i) => i === periodIndex ? [start, event.target.value] : pair))}
            aria-invalid={Boolean(start && end && start >= end)}
            aria-describedby={start && end && start >= end ? `${fieldsId}-${day}-${periodIndex}` : undefined}/></label>
          {start && end && start >= end && <p id={`${fieldsId}-${day}-${periodIndex}`} role="alert">{t("Closing time must be later than opening time.")}</p>}
          <Button type="button" variant="secondary" onPress={() => setPeriods(periods.filter((_, i) => i !== periodIndex))}>{t("Remove period")} {periodIndex + 1}</Button>
        </div>)}
        <Button type="button" variant="secondary" onPress={() => setPeriods([...periods, ["11:00", "22:00"]])}>{t("Add opening period")}</Button>
      </fieldset>;
    })}
    <fieldset><legend>{t("Closed dates")}</legend>
      {closures.map((date, index) => <div className="commerce-fields" key={index}>
        <label>{t("Closure")} {index + 1}<input type="date" required value={date} onChange={event =>
          setClosures(closures.map((value, i) => i === index ? event.target.value : value))}/></label>
        <Button type="button" variant="secondary" onPress={() => setClosures(closures.filter((_, i) => index !== i))}>{t("Remove closure")} {index + 1}</Button>
      </div>)}
      <Button type="button" variant="secondary" onPress={() => setClosures([...closures, ""])}>{t("Add closed date")}</Button>
    </fieldset>
  </details>;
}
const workflow: Partial<Record<Stage, Stage[]>> = {
  received: ["accepted", "rejected"], accepted: ["preparing", "cancelled"], preparing: ["ready"],
  ready: ["out_for_delivery", "delivered"], out_for_delivery: ["delivered"],
};
const collections: string[] = ["delivery-zones", "menu-items", "toppings", "ingredients", "menus", "categories", "couriers", "shifts",
  "team", "promotions", "reviews", "review-options", "cancellation-reasons", "content", "ads", "crm", "follow-ups",
  "notification-templates", "reports", "kpis", "payouts"];
const defaults: Record<string, Record<string, unknown>> = {
  "delivery-zones": { name: "Delivery zone", prefixes: [], active: true },
  "menu-items": { id: "", name: "", price: 0, available: true, ingredients: [], allergens: [], sizes: [], toppings: [], removable: [] },
  toppings: { name: "", price: 0, available: true }, promotions: { name: "", code: "", amount: 0, minimum: 0, active: true },
};

function DeliveryZoneFields({ initial }: { initial: Row }) {
  const euro = (value: unknown) => typeof value === "number" ? String(value / 100) : "";
  return <fieldset className="commerce-fields">
    <legend>Delivery zone</legend>
    <label>Zone name<Input name="name" maxLength={150} defaultValue={String(initial.name ?? "")}/></label>
    <label>Austrian postcode prefixes (one per line)<TextArea name="prefixes" rows={3} required
      defaultValue={Array.isArray(initial.prefixes) ? initial.prefixes.join("\n") : ""}/></label>
    <label>Minimum order override (€)<Input name="minimum" type="number" min={0} max={1000} step=".01" defaultValue={euro(initial.minimum)}/></label>
    <label>Delivery fee override (€)<Input name="fee" type="number" min={0} max={1000} step=".01" defaultValue={euro(initial.fee)}/></label>
    <label>Delivery time override (minutes)<Input name="etaMinutes" type="number" min={5} max={240}
      defaultValue={typeof initial.etaMinutes === "number" ? String(initial.etaMinutes) : ""}/></label>
    <p>Leave overrides blank to use the restaurant settings.</p>
    <label><input name="active" type="checkbox" defaultChecked={initial.active !== false}/> Enable this zone</label>
  </fieldset>;
}
const money = (cents: number) => new Intl.NumberFormat("en-AT", { style: "currency", currency: "EUR" }).format(cents / 100);
const label = (value: string) => value.replaceAll("_", " ").replaceAll("-", " ");
const navIcons = { orders: Inbox, restaurant: Store, restaurants: Store, records: Layers, support: MessagesSquare, transactions: Receipt, reports: ChartColumn, team: Users };
const activeQueue = "Active orders";
const queues = [
  { title: "Incoming", stages: ["received"], icon: Inbox },
  { title: "In kitchen", stages: ["accepted", "preparing"], icon: CookingPot },
  { title: "Ready for pickup", stages: ["ready"], icon: PackageCheck },
  { title: "On the road", stages: ["out_for_delivery"], icon: Bike },
];
const activeStages = new Set(queues.flatMap(group => group.stages));
const orderGerman: Record<string, string> = {
  "Active orders": "Aktive Bestellungen",
  "No active orders.": "Keine aktiven Bestellungen.",
  "Try again": "Erneut versuchen",
  "Could not refresh support tickets.": "Supportanfragen konnten nicht aktualisiert werden.",
  "Loading support tickets…": "Supportanfragen werden geladen …",
  "No support tickets for this order.": "Für diese Bestellung gibt es keine Supportanfragen.",
  "No support tickets.": "Keine Supportanfragen vorhanden.",
  "Show all tickets": "Alle Supportanfragen anzeigen",
  "Loading restaurant settings…": "Restauranteinstellungen werden geladen …",
  "Enter closures as YYYY-MM-DD dates.": "Gib gültige Schließtage im Format JJJJ-MM-TT ein.",
  "Enter opening periods such as 11:00–22:00.": "Gib Öffnungszeiten wie 11:00–22:00 ein.",
  "Closing time must be later than opening time.": "Die Schließzeit muss nach der Öffnungszeit liegen.",
  "Order availability": "Bestellverfügbarkeit",
  "Preparation and delivery (minutes)": "Zubereitung und Lieferung (Minuten)",
  "Orders per time slot": "Bestellungen pro Zeitfenster",
  "Minimum order (€)": "Mindestbestellwert (€)",
  "Delivery fee (€)": "Liefergebühr (€)",
  "VAT included in delivery fee (%)": "In der Liefergebühr enthaltene Umsatzsteuer (%)",
  "Restaurant phone": "Telefon des Restaurants",
  "Restaurant address": "Adresse des Restaurants",
  "Save restaurant settings": "Restauranteinstellungen speichern",
  "Saved": "Gespeichert",
  "Opening hours and closures (Vienna time)": "Öffnungszeiten und Schließtage (Wiener Zeit)",
  "Restrict ordering to weekly opening hours": "Bestellungen auf wöchentliche Öffnungszeiten beschränken",
  "Monday": "Montag",
  "Tuesday": "Dienstag",
  "Wednesday": "Mittwoch",
  "Thursday": "Donnerstag",
  "Friday": "Freitag",
  "Saturday": "Samstag",
  "Sunday": "Sonntag",
  "Closed": "Geschlossen",
  "Opens": "Öffnet",
  "Closes": "Schließt",
  "Remove period": "Zeitraum entfernen",
  "Add opening period": "Öffnungszeit hinzufügen",
  "Closed dates": "Schließtage",
  "Closure": "Schließtag",
  "Remove closure": "Schließtag entfernen",
  "Add closed date": "Schließtag hinzufügen",
  "Incoming": "Neu eingegangen",
  "In kitchen": "In der Küche",
  "Ready for pickup": "Abholbereit",
  "No courier assigned": "Kein Kurier zugeteilt",
  "Open courier dispatch": "Kurierzuteilung öffnen",
  "On the road": "Unterwegs",
  "Needs attention": "Handlungsbedarf",
  "Choose next status": "Nächsten Status auswählen",
  "Base item allergens": "Allergene des Grundprodukts",
  "Allergen information unavailable": "Keine Allergenangaben verfügbar",
  "Menu availability": "Verfügbarkeit der Speisekarte",
  "Sold out": "Ausverkauft",
  "Available": "Verfügbar",
  "Make available": "Verfügbar machen",
  "Mark sold out": "Als ausverkauft markieren",
  "Shared menu details": "Gemeinsame Speisekarte bearbeiten",
  "Product name": "Produktname",
  "Product image path": "Pfad zum Produktbild",
  "Use the path of an image shipped with the customer app, such as /menu/american.webp.": "Verwende den Pfad eines Bildes aus der Kunden-App, zum Beispiel /menu/american.webp.",
  "Gross price (€)": "Bruttopreis (€)",
  "Included VAT rate (%)": "Enthaltener USt.-Satz (%)",
  "Verified allergens (one per line)": "Geprüfte Allergene (eines pro Zeile)",
  "Save menu details": "Speisekarte speichern",
  "Orders paused": "Bestellannahme pausiert",
  "Pause orders": "Bestellannahme pausieren",
  "Resume orders": "Bestellannahme fortsetzen",
  "Loading restaurants…": "Restaurants werden geladen …",
  "Could not load restaurants.": "Restaurants konnten nicht geladen werden.",
  "No restaurants yet.": "Noch keine Restaurants vorhanden.",
  "Order number": "Bestellnummer",
  "Order lookup timed out. Try again.": "Die Bestellsuche hat zu lange gedauert. Versuche es erneut.",
  "Find order": "Bestellung suchen",
  "Clear search": "Suche zurücksetzen",
  "Search result": "Suchergebnis",
  "Orders needing attention": "Bestellungen mit Handlungsbedarf",
  "Show all": "Alle anzeigen",
  "Receipt accepted by email provider": "Beleg vom E-Mail-Dienst angenommen",
  "Support for this order": "Hilfe zu dieser Bestellung",
  "ETA (minutes)": "Voraussichtliche Lieferzeit (Minuten)",
  "Reason for declining or cancelling": "Grund für Ablehnung oder Stornierung",
  "Refund": "Rückerstatten",
  "Loading orders…": "Bestellungen werden geladen …",
  "Loading orders needing attention…": "Bestellungen mit Handlungsbedarf werden geladen …",
  "Could not refresh orders needing attention.": "Bestellungen mit Handlungsbedarf konnten nicht aktualisiert werden.",
  "No orders need attention.": "Keine Bestellung erfordert eine Aktion.",
  "Orders could not be loaded. Retrying…": "Bestellungen konnten nicht geladen werden. Neuer Versuch …",
  "Refund failed": "Rückerstattung fehlgeschlagen",
  "Refund pending": "Rückerstattung ausständig",
  "Payment unconfirmed for at least 30 minutes": "Zahlung seit mindestens 30 Minuten unbestätigt",
  "Waiting for restaurant for at least 5 minutes": "Wartet seit mindestens fünf Minuten auf das Restaurant",
  "Delivery overdue": "Lieferung überfällig",
  "Pause incoming orders": "Bestellannahme pausieren",
  "Could not confirm the change. Check the current order intake status before trying again.": "Die Änderung konnte nicht bestätigt werden. Prüfe den aktuellen Status der Bestellannahme, bevor du es erneut versuchst.",
  "Resume incoming orders": "Bestellannahme fortsetzen",
  "Accepting orders": "Bestellannahme aktiv",
  "Order intake paused": "Bestellannahme pausiert",
  "Order overview": "Bestellübersicht",
  "All orders": "Alle Bestellungen",
  "Placed": "Bestellt",
  "Accept by": "Annehmen bis",
  "Delivery due": "Lieferung bis",
  "Overdue": "Überfällig",
  "Order details": "Bestelldetails",
  "Order timeline": "Bestellverlauf",
  "Status": "Status",
  "Update status": "Status aktualisieren",
  "No orders in this stage.": "Keine Bestellungen in diesem Status.",
  "No orders yet.": "Noch keine Bestellungen.",
  "Awaiting restaurant acceptance": "Wartet auf Annahme durch das Restaurant",
  "Connecting to orders…": "Bestellungen werden verbunden …",
  "Orders refresh every 10 seconds while the live connection reconnects.": "Bis zur Wiederverbindung werden Bestellungen alle 10 Sekunden aktualisiert.",
  "Orders could not be refreshed. Showing the last loaded orders while retrying.": "Die Aktualisierung ist fehlgeschlagen. Die zuletzt geladenen Bestellungen bleiben sichtbar."
};
const orderTimes = Object.fromEntries(["en", "de"].map(language => [language, new Intl.DateTimeFormat(language + "-AT", {
  dateStyle: "short", timeStyle: "short", timeZone: "Europe/Vienna",
})]));

function acceptanceDeadline(order: StaffOrder) {
  const receivedAt = order.events.reduce<string | undefined>((latest, event) =>
    event.stage === "received" && (!latest || event.at > latest) ? event.at : latest, undefined) ?? order.date;
  return new Date(Date.parse(receivedAt) + restaurantWaitMinutes * 60_000).toISOString();
}

function nextDeadline(order: StaffOrder) {
  return order.stage === "received" && order.paymentStatus === "paid"
    ? acceptanceDeadline(order) : orderDeliveryTime(order);
}

function orderAttention(order: StaffOrder) {
  const stalled = (at: string, minutes: number) => Date.now() - Date.parse(at) >= minutes * 60_000;
  if (order.paymentStatus === "refund_failed") return "Refund failed";
  if (order.paymentStatus === "refund_pending") return "Refund pending";
  if (order.stage === "pending_payment" && order.paymentStatus === "pending" && stalled(order.date, paymentWaitMinutes)) {
    return "Payment unconfirmed for at least 30 minutes";
  }
  if (order.stage === "received" && order.paymentStatus === "paid" && Date.parse(acceptanceDeadline(order)) <= Date.now()) {
    return "Waiting for restaurant for at least 5 minutes";
  }
  if (["accepted", "preparing", "ready", "out_for_delivery"].includes(order.stage) &&
      order.paymentStatus === "paid" && Date.parse(orderDeliveryTime(order)) <= Date.now()) {
    return "Delivery overdue";
  }
  return null;
}

export function CommerceConsole({ role, staffRole = "owner", initialTab, initialCollection }: { role: "business" | "admin"; staffRole?: string; initialTab?: string; initialCollection?: string }) {
  const owner = role === "business" && staffRole === "owner";
  const restricted = role === "business" && ["kitchen", "dispatch"].includes(staffRole);
  const tabs = restricted ? ["orders"] : ["orders", role === "business" ? "restaurant" : "restaurants", "records", "support", "transactions", "reports", ...(owner ? ["team"] : [])];
  const [tab, setTab] = useState(initialTab && tabs.includes(initialTab) ? initialTab : "orders");
  const [orders, setOrders] = useState<StaffOrder[]>([]);
  const [ordersLoaded, setOrdersLoaded] = useState(false);
  const [ordersUnavailable, setOrdersUnavailable] = useState(false);
  const [queue, setQueue] = useState(activeQueue);
  const [referenceQuery, setReferenceQuery] = useState("");
  const [foundOrder, setFoundOrder] = useState<StaffOrder | null>(null);
  const searchResultHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (foundOrder && tab === "orders") searchResultHeading.current?.focus();
  }, [foundOrder, tab]);
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [attentionOrders, setAttentionOrders] = useState<StaffOrder[] | null>(null);
  const [attentionUnavailable, setAttentionUnavailable] = useState(false);
  const currentQueue = queues.find(group => group.title === queue);
  const visibleOrders = foundOrder
    ? [orders.find(order => order.reference === foundOrder.reference) ?? foundOrder]
    : currentQueue || queue === activeQueue ? orders
      .filter(order => currentQueue ? currentQueue.stages.includes(order.stage) : activeStages.has(order.stage))
      .sort((first, second) => nextDeadline(first).localeCompare(nextDeadline(second)))
    : attentionOnly ? attentionOrders ?? [] : orders;
  const visibleQueueUnavailable = attentionOnly ? attentionUnavailable : ordersUnavailable;
  const visibleQueueLoaded = attentionOnly ? attentionOrders !== null : ordersLoaded;
  const emptyQueueMessage = !visibleQueueLoaded
    ? attentionOnly ? "Loading orders needing attention…" : "Loading orders…"
    : attentionOnly ? "No orders need attention." : queue === activeQueue ? "No active orders."
      : queue ? "No orders in this stage." : "No orders yet.";
  const [venues, setVenues] = useState<{ owner: string; name: string; accepting: boolean }[]>([]);
  const [venueStatus, setVenueStatus] = useState<"loading" | "ready" | "error">("loading");
  const [venue, setVenue] = useState("");
  const [orderLanguage, setOrderLanguage] = useState<"en" | "de">("en");
  useEffect(() => {
    const saved = localStorage.getItem("yespizz-staff-language");
    setOrderLanguage(saved === "de" || (!saved && navigator.language.startsWith("de")) ? "de" : "en");
  }, []);
  const orderText = (key: string) => (orderLanguage === "de" ? orderGerman[key] : undefined) ?? key;
  const statusText = (status: string) => orderStatusLabel(status, orderLanguage === "de");
  const [orderConnection, setOrderConnection] = useState<"connecting" | "live" | "polling" | "unavailable">("connecting");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [collection, chooseCollection] = useState(initialCollection && collections.includes(initialCollection) ? initialCollection : "delivery-zones");
  const [rows, setRows] = useState<Row[]>([]);
  const [tickets, setTickets] = useState<Row[]>([]);
  const [ticketsStatus, setTicketsStatus] = useState<"loading" | "ready" | "error">("loading");
  const [editId, setEditId] = useState("");
  const [editor, setEditor] = useState("");
  const intakeRevision = useRef(0);
  const [settings, setSettings] = useState<typeof blank | null>(null);
  const [selectedStage, setSelectedStage] = useState("");
  const [active, setActive] = useState("");
  const [ticket, chooseTicket] = useState("");
  const [supportReference, setSupportReference] = useState("");
  const [connect, setConnect] = useState<{ enabled: boolean; ready: boolean }>();
  const [report, setReport] = useState<SalesReport>();
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [inviteMessage, setInviteMessage] = useState("");
  const api = useCallback(async <T,>(path: string, method = "GET", data?: unknown, signal?: AbortSignal): Promise<T> => {
    const response = await fetch(`/api/v1/${role}/${path}`, { method, cache: "no-store", signal,
      ...(data !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }) });
    const value = await response.json().catch(() => {
      if (signal?.aborted) throw signal.reason;
      return null;
    });
    if (!response.ok) throw new Error(value?.error ?? "The request failed.");
    return value;
  }, [role]);
  const failure = (cause: unknown) => setError(cause instanceof Error ? cause.message : "The request failed.");
  const orderRevision = useRef(0);
  const retryRestaurantOrders = useRef<(() => Promise<void>) | null>(null);
  const applyOrders = useCallback((snapshot: StaffOrder[]) => {
    orderRevision.current++;
    setOrders(snapshot);
    setOrdersLoaded(true);
    setOrdersUnavailable(false);
  }, []);
  const loadOrders = useCallback(async () => {
    const revision = orderRevision.current;
    try {
      const signal = AbortSignal.timeout(8000);
      const [snapshot, attention] = await Promise.allSettled([
        api<StaffOrder[]>("orders", "GET", undefined, signal),
        role === "admin" ? api<StaffOrder[]>("orders?attention=1", "GET", undefined, signal) : undefined,
      ]);
      if (revision !== orderRevision.current) return;
      if (snapshot.status === "fulfilled" && Array.isArray(snapshot.value)) applyOrders(snapshot.value);
      else setOrdersUnavailable(true);
      if (role === "admin") {
        if (attention.status === "fulfilled" && Array.isArray(attention.value)) {
          setAttentionOrders(attention.value);
          setAttentionUnavailable(false);
        } else setAttentionUnavailable(true);
      }
    } catch {
      if (revision === orderRevision.current) setOrdersUnavailable(true);
    }
  }, [api, applyOrders, role]);
  const suffix = role === "admin" && venue ? `?restaurant=${encodeURIComponent(venue)}` : "";
  const loadRows = useCallback(() => api<Row[]>(`${collection}${suffix}`).then(setRows).catch(failure), [api, collection, suffix]);
  const loadSupport = useCallback(async () => {
    setTicketsStatus("loading");
    try {
      const rows = await api<Row[]>("support", "GET", undefined, AbortSignal.timeout(8000));
      if (!Array.isArray(rows)) throw new Error("Invalid ticket list.");
      setTickets(rows);
      setTicketsStatus("ready");
    } catch {
      setTicketsStatus("error");
    }
  }, [api]);
  const loadVenues = useCallback(async () => {
    setVenueStatus("loading");
    try {
      const snapshot = await api<typeof venues>("restaurants", "GET", undefined, AbortSignal.timeout(8000));
      if (!Array.isArray(snapshot)) throw new Error("Invalid restaurant list");
      setVenues(snapshot);
      setVenueStatus("ready");
    } catch {
      setVenueStatus("error");
    }
  }, [api]);
  useEffect(() => {
    if (role === "admin") void loadVenues();
    else if (!restricted) {
      const revision = intakeRevision.current;
      api<typeof blank | null>("restaurant").then(data => {
        if (revision === intakeRevision.current) setSettings({ ...blank, ...data });
      }).catch(failure);
      if (owner) api<{ enabled: boolean; ready: boolean }>("connect").then(setConnect).catch(failure);
    }
  }, [api, role, owner, restricted, loadVenues]);
  useEffect(() => {
    if (tab !== "orders" || role !== "business" || restricted || busy) return;
    let active = true;
    let pending = false;
    async function refreshIntake() {
      if (pending) return;
      pending = true;
      const revision = intakeRevision.current;
      try {
        const current = await api<typeof blank | null>("restaurant", "GET", undefined, AbortSignal.timeout(8000));
        if (active && revision === intakeRevision.current) setSettings({ ...blank, ...current });
      } catch {
        // Keep the last confirmed intake setting until the next refresh.
      } finally {
        pending = false;
      }
    }
    const timer = setInterval(refreshIntake, 10000);
    window.addEventListener("focus", refreshIntake);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", refreshIntake);
    };
  }, [api, busy, restricted, role, tab]);
  useEffect(() => {
    if (tab !== "orders" && tab !== "transactions") return;
    if (role === "business" && tab === "orders") {
      let stream: EventSource | null = null;
      let active = true;
      let live = false;
      let pollController: AbortController | null = null;
      let lastStreamEvent = 0;
      setOrderConnection("connecting");
      async function poll() {
        if (!active || live || pollController || !navigator.onLine) return;
        const controller = new AbortController();
        pollController = controller;
        const startedAt = orderRevision.current;
        try {
          const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
          const snapshot = await api<StaffOrder[]>("orders", "GET", undefined, signal);
          if (!Array.isArray(snapshot)) throw new Error("Invalid order snapshot");
          if (active && startedAt === orderRevision.current) {
            applyOrders(snapshot);
            setOrderConnection("polling");
          }
        } catch {
          if (active && startedAt === orderRevision.current) {
            setOrdersUnavailable(true);
            setOrderConnection("unavailable");
          }
        } finally {
          if (pollController === controller) pollController = null;
        }
      }
      function connect() {
        if (!navigator.onLine || typeof EventSource === "undefined") return;
        stream?.close();
        const connection = new EventSource("/api/v1/business/orders/stream");
        stream = connection;
        lastStreamEvent = Date.now();
        connection.onmessage = event => {
          if (!active || stream !== connection) return;
          try {
            const snapshot: unknown = JSON.parse(event.data);
            if (!Array.isArray(snapshot)) throw new Error("Invalid order snapshot");
            lastStreamEvent = Date.now();
            live = true;
            applyOrders(snapshot);
            pollController?.abort();
            pollController = null;
            setOrderConnection("live");
          } catch {
            live = false;
            void poll();
          }
        };
        connection.addEventListener("heartbeat", () => {
          if (stream === connection && live) lastStreamEvent = Date.now();
        });
        connection.onerror = () => {
          if (!active || stream !== connection) return;
          if (live) setOrderConnection("connecting");
          live = false;
          void poll();
        };
      }
      function reconnect() {
        live = false;
        connect();
        void poll();
      }
      function disconnect() {
        pollController?.abort();
        pollController = null;
        stream?.close();
        stream = null;
        live = false;
        orderRevision.current++;
        setOrdersUnavailable(true);
        setOrderConnection("unavailable");
      }
      function refreshOrders() {
        if (!navigator.onLine) return;
        if (stream && Date.now() - lastStreamEvent >= 15000) {
          live = false;
          setOrderConnection("connecting");
          connect();
        }
        void poll();
      }
      function onVisibilityChange() {
        if (document.visibilityState === "visible") refreshOrders();
      }
      window.addEventListener("online", reconnect);
      window.addEventListener("offline", disconnect);
      window.addEventListener("focus", refreshOrders);
      document.addEventListener("visibilitychange", onVisibilityChange);
      retryRestaurantOrders.current = async () => {
        if (!live) connect();
        await poll();
      };
      if (navigator.onLine) reconnect();
      else disconnect();
      const timer = setInterval(refreshOrders, 10000);
      return () => {
        active = false;
        pollController?.abort();
        retryRestaurantOrders.current = null;
        window.removeEventListener("online", reconnect);
        window.removeEventListener("offline", disconnect);
        window.removeEventListener("focus", refreshOrders);
        document.removeEventListener("visibilitychange", onVisibilityChange);
        clearInterval(timer);
        stream?.close();
      };
    }
    const poll = () => {
      if (navigator.onLine) void loadOrders();
    };
    const disconnect = () => {
      orderRevision.current++;
      setOrdersUnavailable(true);
    };
    if (navigator.onLine) poll();
    else disconnect();
    const timer = setInterval(poll, 10000);
    window.addEventListener("online", poll);
    window.addEventListener("offline", disconnect);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", poll);
      window.removeEventListener("offline", disconnect);
      orderRevision.current++;
    };
  }, [api, applyOrders, loadOrders, tab, role]);
  useEffect(() => {
    if (tab === "records") void loadRows();
    if (tab === "support") void loadSupport();
    if (tab === "reports") void api<SalesReport>("reports/sales").then(setReport).catch(failure);
    if (tab === "team" && owner) void api<TeamMember[]>("team").then(setTeam).catch(failure);
  }, [api, loadRows, loadSupport, tab, owner]);

  async function run(work: () => Promise<void>, announceSave = true) {
    setBusy(true); setError(""); setNotice("");
    try { await work(); if (announceSave) setNotice("Saved"); } catch (cause) { failure(cause); }
    finally { setBusy(false); }
  }

  const visibleTickets = supportReference ? tickets.filter(row => row.reference === supportReference) : tickets;
  const selectedTicket = visibleTickets.find(row => row.id === ticket);
  function stagesFor(stage: Stage) {
    if (stage === "ready" || stage === "out_for_delivery") return [];
    const options = workflow[stage] ?? [];
    if (staffRole === "kitchen") return options.filter(value => ["accepted", "rejected", "preparing", "ready"].includes(value));
    if (staffRole === "dispatch") return options.filter(value => ["out_for_delivery", "delivered"].includes(value));
    return options;
  }
  return <div className="commerce-workspace"><aside className="commerce-sidebar">
    <div className="commerce-brand"><span><Pizza size={24}/></span>Yespizz</div>
    <nav aria-label="Commerce">{tabs.map(key => {
      const Icon = navIcons[key as keyof typeof navIcons];
      return <Button key={key} variant={tab === key ? "primary" : "ghost"} aria-current={tab === key ? "page" : undefined}
        onPress={() => { setTab(key); setError(""); setNotice(""); }}><Icon size={18}/>{label(key)}</Button>;
    })}</nav></aside>
    <main className="dispatch commerce-main">
    <header className="commerce-heading"><div><small>{role === "business" ? "Restaurant workspace" : "Administration"}</small>
      <h1>{tab === "orders" ? orderText("Order overview") : label(tab)}</h1></div>
      {(tab === "orders" || tab === "restaurant" || (tab === "records" && collection === "menu-items")) && <select aria-label="Language / Sprache" value={orderLanguage} onChange={event => {
        const language = event.target.value === "de" ? "de" : "en";
        localStorage.setItem("yespizz-staff-language", language);
        setOrderLanguage(language);
      }}><option value="en">English</option><option value="de">Deutsch</option></select>}
      {(tab === "orders" || tab === "restaurant") && role === "business" && (owner || staffRole === "manager") && settings && <div>
        <p role="status">{orderText(settings.accepting ? "Accepting orders" : "Order intake paused")}</p>
        <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => void run(async () => {
          intakeRevision.current++;
          try {
            const updated = await api<typeof blank>("restaurant", "PATCH", { accepting: !settings.accepting }, AbortSignal.timeout(8000));
            setSettings({ ...blank, ...updated });
          } catch (cause) {
            if (!(cause instanceof DOMException) || cause.name !== "TimeoutError") throw cause;
            const current = await api<typeof blank>("restaurant", "GET", undefined, AbortSignal.timeout(8000)).catch(() => null);
            if (current) setSettings({ ...blank, ...current });
            if (current?.accepting !== !settings.accepting) {
              throw new Error("Could not confirm the change. Check the current order intake status before trying again.");
            }
          }
        }, false)}>{orderText(settings.accepting ? "Pause incoming orders" : "Resume incoming orders")}</Button>
      </div>}
      {staffRole !== "kitchen" && <a href="/dashboard/dispatch"><MapPin size={16}/> Delivery map</a>}</header>
    {tab === "orders" && role === "business" && orderConnection !== "live" && <p role="status" lang={orderLanguage === "de" ? "de-AT" : "en"}>
      {orderConnection === "connecting" ? orderText("Connecting to orders…") : orderConnection === "polling" ? orderText("Orders refresh every 10 seconds while the live connection reconnects.") : orderText(ordersLoaded ? "Orders could not be refreshed. Showing the last loaded orders while retrying." : "Orders could not be loaded. Retrying…")}
    </p>}
    {tab === "orders" && role === "business" && orderConnection === "unavailable" &&
      <Button size="sm" variant="secondary" onPress={() => void retryRestaurantOrders.current?.()}>{orderText("Try again")}</Button>}
    {role === "admin" && ordersUnavailable && (tab === "orders" || tab === "transactions") &&
      <div role="status">
        <p>{orderText(ordersLoaded ? "Orders could not be refreshed. Showing the last loaded orders while retrying." : "Orders could not be loaded. Retrying…")}</p>
        <Button size="sm" variant="secondary" onPress={() => void loadOrders()}>{orderText("Try again")}</Button>
      </div>}
    {error && <p role="alert">{orderText(error)}</p>}{notice && <p role="status">{orderText(notice)}</p>}
    {tab === "orders" && <div className="commerce-metrics"><Button variant="secondary" aria-pressed={queue === activeQueue} onPress={() => {
      setAttentionOnly(false);
      setFoundOrder(null);
      setQueue(queue === activeQueue ? "" : activeQueue);
    }}>{orderText(activeQueue)} <strong>{orders.filter(order => activeStages.has(order.stage)).length}</strong></Button>
      {queues.map(({title, stages, icon: Icon}) =>
      <Button key={title} variant="secondary" aria-pressed={queue === title} onPress={() => {
        setAttentionOnly(false);
        setFoundOrder(null);
        setQueue(queue === title ? "" : title);
      }}>
        <span><Icon size={18}/>{orderText(title)}</span><strong>{orders.filter(order => stages.includes(order.stage)).length}</strong>
      </Button>)}{role === "admin" && <Button variant="secondary" aria-pressed={attentionOnly} onPress={() => {
        setQueue("");
        setFoundOrder(null);
        setAttentionOnly(!attentionOnly);
      }}>{orderText("Needs attention")} <strong>{attentionOrders?.length === 250 ? "250+" : attentionOrders?.length ?? "…"}</strong></Button>}</div>}
    <div className={tab === "orders" && role === "business" && staffRole !== "kitchen" ? "commerce-columns" : undefined}>
    <div className="commerce-content">
    {tab === "orders" && role === "admin" && <form onSubmit={event => {
      event.preventDefault();
      setFoundOrder(null);
      void run(async () => {
        const reference = referenceQuery.trim();
        const signal = AbortSignal.timeout(8000);
        const result = await api<StaffOrder>(`orders/${encodeURIComponent(reference)}`, "GET", undefined, signal)
          .catch(cause => {
            if (signal.aborted) throw new Error("Order lookup timed out. Try again.");
            throw cause;
          });
        setFoundOrder(result);
        setSelectedStage("");
        setActive(result.reference);
      }, false);
    }}>
      <label>{orderText("Order number")}<Input type="search" required maxLength={100} value={referenceQuery} onChange={event => setReferenceQuery(event.target.value)}/></label>
      <Button type="submit" isDisabled={busy || !referenceQuery.trim()}>{orderText("Find order")}</Button>
      {foundOrder && <Button type="button" variant="ghost" onPress={() => { setFoundOrder(null); setReferenceQuery(""); }}>{orderText("Clear search")}</Button>}
    </form>}
    {tab === "orders" && <header><h2 ref={searchResultHeading} tabIndex={foundOrder ? -1 : undefined}>{foundOrder ? orderText("Search result") : attentionOnly ? orderText("Orders needing attention") : orderText(queue || "All orders")}</h2>{queue && !foundOrder && <Button size="sm" variant="ghost" onPress={() => setQueue("")}>{orderText("Show all")}</Button>}</header>}
    {tab === "orders" && attentionOnly && !foundOrder && attentionUnavailable && <div role="alert">
      {orderText("Could not refresh orders needing attention.")}{" "}<Button size="sm" variant="secondary" onPress={() => void loadOrders()}>{orderText("Try again")}</Button>
    </div>}
    {tab === "orders" && (visibleOrders.length ? visibleOrders.map(order => <Card key={order.reference}><Card.Content>
      <small className="commerce-ref">{order.reference}</small><h2>{order.owner === "yespizz" && order.stage === "received" ? orderText("Awaiting restaurant acceptance") : statusText(order.stage)}</h2>
      <p>{money(order.total)} · {statusText(order.paymentStatus)} · {[order.address.line, order.address.postalCode, order.address.city].filter(Boolean).join(", ")}</p>
      {order.stage === "ready" && !order.courierId && staffRole !== "kitchen" && <p>
        <strong>{orderText("No courier assigned")}</strong>{" · "}
        <a href="/dashboard/dispatch">{orderText("Open courier dispatch")}</a>
      </p>}
      {role === "admin" && orderAttention(order) && <p><strong>{orderText(orderAttention(order) ?? "")}</strong></p>}
      <p>{orderText("Placed")} <time dateTime={order.date}>{orderTimes[orderLanguage]!.format(new Date(order.date))}</time>
        {activeStages.has(order.stage) && <> · {orderText(order.stage === "received" && order.paymentStatus === "paid" ? "Accept by" : "Delivery due")} <time dateTime={nextDeadline(order)}>{orderTimes[orderLanguage]!.format(new Date(nextDeadline(order)))}</time>
          {Date.parse(nextDeadline(order)) <= Date.now() && <> · {orderText("Overdue")}</>}</>}
      </p>
      <Button id={`order-toggle-${order.reference}`} size="sm" variant="secondary" aria-expanded={active === order.reference}
        aria-controls={`order-details-${order.reference}`} aria-label={`${orderText("Order details")} · ${order.reference}`}
        onPress={() => { setSelectedStage(""); setActive(active === order.reference ? "" : order.reference); }}>{orderText("Order details")}</Button>
      <div id={`order-details-${order.reference}`} role="region" aria-labelledby={`order-toggle-${order.reference}`} hidden={active !== order.reference}>
      {active === order.reference && <>
        <p>{order.name} {order.phone}</p><p>{order.address.deliveryNotes}</p>
        {role === "admin" && <Button size="sm" variant="secondary" onPress={() => {
          chooseTicket("");
          setSupportReference(order.reference);
          setTab("support");
        }}>{orderText("Support for this order")}</Button>}
        {role === "admin" && foundOrder?.reference === order.reference && foundOrder.receipt?.sentAt && <p>
          {orderText("Receipt accepted by email provider")}{" · "}
          <time dateTime={foundOrder.receipt.sentAt}>{orderTimes[orderLanguage]!.format(new Date(foundOrder.receipt.sentAt))}</time>
          {foundOrder.receipt.providerMessageId && <> · <code>{foundOrder.receipt.providerMessageId}</code></>}
        </p>}
        <details><summary>{orderText("Order timeline")}</summary><ol>{order.events.map((event, index) =>
          <li key={index}><time dateTime={event.at}>{orderTimes[orderLanguage]!.format(new Date(event.at))}</time>{" · "}{statusText(event.stage)}{event.reason && ` · ${event.reason}`}</li>
        )}</ol></details>
        <ul>{order.lines.map((line, index) => <li key={`${line.id}-${index}`}>
          {line.quantity} × {line.name}{line.size && ` · ${line.size}`}{line.toppings.length > 0 && ` · +${line.toppings.join(", ")}`}{line.removed.length > 0 && ` · −${line.removed.join(", ")}`}
          <p>{line.baseAllergens?.length ? <>{orderText("Base item allergens")} · {line.baseAllergens.join(", ")}</> : orderText("Allergen information unavailable")}</p>
        </li>)}</ul>
        {stagesFor(order.stage).length > 0 && <form onSubmit={event => {
          event.preventDefault(); const data = new FormData(event.currentTarget); const stage = data.get("stage");
          void run(async () => {
            await api(`orders/${encodeURIComponent(order.reference)}/status`, "PATCH", { stage, reason: data.get("reason") ?? "", ...(data.get("eta") && { etaMinutes: Number(data.get("eta")) }) });
            await loadOrders();
          });
        }}>
          <label>{orderText("Status")} <select key={order.stage} name="stage" required defaultValue="" onChange={event => setSelectedStage(event.target.value)}>
            <option value="" disabled>{orderText("Choose next status")}</option>
            {stagesFor(order.stage).map(stage => <option value={stage} key={stage}>{statusText(stage)}</option>)}
          </select></label>
          {order.stage === "received" && <label>{orderText("ETA (minutes)")}<Input name="eta" type="number" min={5} max={240} /></label>}
          {stagesFor(order.stage).includes(selectedStage as Stage) && ["rejected", "cancelled"].includes(selectedStage) && <label>{orderText("Reason for declining or cancelling")}<Input name="reason" maxLength={500} required /></label>}
          <Button type="submit" size="sm" isDisabled={busy}>{orderText("Update status")}</Button>
        </form>}

        {role === "admin" && ["paid", "refund_failed"].includes(order.paymentStatus) && ["cancelled", "rejected", "delivered"].includes(order.stage) &&
          <Button variant="danger" size="sm" isDisabled={busy} onPress={() => {
            if (!window.confirm(`Refund ${money(order.total)} for order ${order.reference}?`)) return;
            void run(async () => {
              const endpoint = `orders/${encodeURIComponent(order.reference)}`;
              await api(`${endpoint}/refunds`, "POST", {});
              if (foundOrder) setFoundOrder(await api<StaffOrder>(endpoint));
              await loadOrders();
            });
          }}>{orderText("Refund")}</Button>}
      </>}
      </div>
    </Card.Content></Card>) : !visibleQueueUnavailable && <p className="commerce-empty" role="status"><Inbox size={24}/>{orderText(emptyQueueMessage)}</p>)}
    {tab === "restaurant" && !settings && !error && <p role="status">{orderText("Loading restaurant settings…")}</p>}
    {tab === "restaurant" && settings && <Card><Card.Content><form onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      const opening = JSON.parse(String(fields.get("opening"))) as OpeningHours | null;
      if (opening && Object.values(opening).some(periods => periods.some(([start, end]) => start >= end))) {
        setError("Closing time must be later than opening time.");
        return;
      }
      void run(async () => {
        const updated = await api<typeof blank>("restaurant", "PATCH", {
          line: fields.get("line"), phone: fields.get("phone"), etaMinutes: Number(fields.get("etaMinutes")),
          slotCapacity: Number(fields.get("slotCapacity")), minimum: Math.round(Number(fields.get("minimum")) * 100),
          fee: Math.round(Number(fields.get("fee")) * 100),
          deliveryTaxRate: fields.get("deliveryTaxRate") ? Math.round(Number(fields.get("deliveryTaxRate")) * 100) : null,
          opening, closedDates: JSON.parse(String(fields.get("closedDates"))) });
        intakeRevision.current++;
        setSettings({ ...blank, ...updated });
      });
    }}><h2>{orderText("Order availability")}</h2>
      <div className="commerce-fields">
        <label>{orderText("Preparation and delivery (minutes)")}<Input type="number" name="etaMinutes" min={5} max={240} required defaultValue={String(settings.etaMinutes)}/></label>
        <label>{orderText("Orders per time slot")}<Input type="number" name="slotCapacity" min={1} max={500} required defaultValue={String(settings.slotCapacity)}/></label>
        <label>{orderText("Minimum order (€)")}<Input type="number" name="minimum" min={0} max={1000} step=".01" required defaultValue={String(settings.minimum / 100)}/></label>
        <label>{orderText("Delivery fee (€)")}<Input type="number" name="fee" min={0} max={1000} step=".01" required defaultValue={String(settings.fee / 100)}/></label>
        <label>{orderText("VAT included in delivery fee (%)")}<Input type="number" name="deliveryTaxRate" min={0} max={100} step=".01"
          defaultValue={settings.deliveryTaxRate === undefined ? "" : String(settings.deliveryTaxRate / 100)}/></label>
        <label>{orderText("Restaurant phone")}<Input type="tel" name="phone" defaultValue={settings.phone}/></label>
      </div>
      <label>{orderText("Restaurant address")}<Input name="line" defaultValue={settings.line}/></label>
      <OpeningHoursFields key={JSON.stringify([settings.opening, settings.closedDates])} opening={settings.opening} closedDates={settings.closedDates} t={orderText} lang={orderLanguage === "de" ? "de-AT" : "en"}/>
      <Button type="submit" isDisabled={busy}>{orderText("Save restaurant settings")}</Button>
    </form></Card.Content></Card>}
    {tab === "restaurants" && <div><a className="commerce-link" href="/dashboard/restaurants/new">Add restaurant</a>
      {venueStatus === "loading" && <p role="status">{orderText("Loading restaurants…")}</p>}
      {venueStatus === "error" && <div role="alert">{orderText("Could not load restaurants.")}{" "}
        <Button size="sm" variant="secondary" onPress={() => void loadVenues()}>{orderText("Try again")}</Button>
      </div>}
      {venueStatus === "ready" && !venues.length && <p role="status">{orderText("No restaurants yet.")}</p>}
      <ul className="commerce-list">{venues.map(shop => {
        const action = orderText(shop.accepting ? "Pause orders" : "Resume orders");
        return <li key={shop.owner}>
          <strong>{shop.name}</strong>{" "}<span role="status">{orderText(shop.accepting ? "Accepting orders" : "Orders paused")}</span>{" "}
          <Button size="sm" onPress={() => { setVenue(shop.owner); setTab("records"); }}>Manage records</Button>{" "}
          <Button size="sm" variant="secondary" isDisabled={busy || venueStatus !== "ready"} aria-label={`${action} · ${shop.name}`} onPress={() => void run(async () => {
            try {
              const updated = await api<{ accepting: boolean }>(`restaurants/${encodeURIComponent(shop.owner)}`, "PATCH", { accepting: !shop.accepting }, AbortSignal.timeout(8000));
              setVenues(current => current.map(venue => venue.owner === shop.owner ? { ...venue, accepting: updated.accepting } : venue));
            } catch (cause) {
              if (!(cause instanceof DOMException) || cause.name !== "TimeoutError") throw cause;
              await loadVenues();
              throw new Error("Could not confirm the change. Check the current order intake status before trying again.");
            }
          })}>{action}</Button>
        </li>;
      })}</ul></div>}
    {tab === "records" && <Card><Card.Content>
      {role === "admin" && <label>Restaurant <select value={venue} onChange={event => { setVenue(event.target.value); setEditor(""); }}><option value="">Global</option>{venues.map(shop => <option key={shop.owner} value={shop.owner}>{shop.name}</option>)}</select></label>}
      <label>Records <select value={collection} onChange={event => { chooseCollection(event.target.value); setEditId(""); setEditor(""); }}>{collections.filter(value => role === "admin" || value !== "team").map(value => <option key={value} value={value}>{label(value)}</option>)}</select></label>
      {collection === "reviews" ? <ul className="commerce-list">{rows.filter(row => typeof row.text === "string").map(row => <li key={row.id}><div><strong>{String(row.rating)}/5</strong><p>{String(row.text)}</p><small>{row.published ? "Published" : "Awaiting approval"}</small></div><Button size="sm" variant="secondary" isDisabled={busy} onPress={() => void run(async () => { await api(`${collection}/${encodeURIComponent(row.id)}${suffix}`, "PATCH", { published: !row.published }); await loadRows(); })}>{row.published ? "Unpublish" : "Publish review"}</Button></li>)}</ul> : <ul>{rows.map(row => <li key={row.id}><Button size="sm" variant="secondary" onPress={() => { setEditId(row.id); setEditor(JSON.stringify(row, null, 2)); }}>{String(row.name || row.id)}</Button></li>)}</ul>}
      {collection === "menu-items" && rows.length > 0 && <ul className="commerce-list" lang={orderLanguage === "de" ? "de-AT" : "en"} aria-label={orderText("Menu availability")}>
        {rows.map(row => <li key={row.id}>
          <span>{String(row.name || row.id)} · {orderText(row.available === false ? "Sold out" : "Available")}</span>
          <Button size="sm" variant="secondary" isDisabled={busy} onPress={() => void run(async () => {
            await api(`menu-items/${encodeURIComponent(row.id)}${suffix}`, "PATCH", { available: row.available === false });
            await loadRows();
          })}>{orderText(row.available === false ? "Make available" : "Mark sold out")}</Button>
          {role === "admin" && !venue && <details>
            <summary>{orderText("Shared menu details")}</summary>
            <form key={JSON.stringify([row.name, row.image, row.price, row.taxRate, row.allergens])} onSubmit={event => {
              event.preventDefault();
              const fields = new FormData(event.currentTarget);
              const allergens = String(fields.get("allergens") ?? "").split("\n").map(value => value.trim()).filter(Boolean);
              const taxRate = String(fields.get("taxRate") ?? "").trim();
              void run(async () => {
                await api(`menu-items/${encodeURIComponent(row.id)}`, "PATCH", {
                  name: String(fields.get("name") ?? "").trim(),
                  image: String(fields.get("image") ?? "").trim(),
                  allergens,
                  price: Math.round(Number(fields.get("price")) * 100),
                  taxRate: taxRate ? Math.round(Number(taxRate) * 100) : null,
                });
                await loadRows();
              });
            }}>
              <label>{orderText("Product name")}<Input name="name" maxLength={120} required defaultValue={String(row.name ?? row.id)} /></label>
              <label>{orderText("Product image path")}<Input name="image" maxLength={300} defaultValue={typeof row.image === "string" ? row.image : ""}
                aria-describedby={`product-image-help-${row.id}`} /></label>
              <small id={`product-image-help-${row.id}`}>{orderText("Use the path of an image shipped with the customer app, such as /menu/american.webp.")}</small>
              <label>{orderText("Gross price (€)")}<Input name="price" type="number" min=".01" max={1000} step=".01" required
                defaultValue={typeof row.price === "number" ? String(row.price / 100) : ""}/></label>
              <label>{orderText("Included VAT rate (%)")}<Input name="taxRate" type="number" min={0} max={100} step=".01"
                defaultValue={typeof row.taxRate === "number" ? String(row.taxRate / 100) : ""}/></label>
              <label>{orderText("Verified allergens (one per line)")} · {String(row.name || row.id)}
                <TextArea name="allergens" rows={3} defaultValue={Array.isArray(row.allergens) ? row.allergens.join("\n") : ""}/>
              </label>
              <Button size="sm" variant="secondary" type="submit" isDisabled={busy}>{orderText("Save menu details")}</Button>
            </form>
          </details>}
        </li>)}
      </ul>}
      {editor ? <form key={`${collection}:${editId}`} onSubmit={event => { event.preventDefault();
        const fields = new FormData(event.currentTarget);
        void run(async () => {
        const value = JSON.parse(editor) as Row; const id = editId || value.id;
        const optionalNumber = (name: string, scale = 1) => {
          const raw = String(fields.get(name) ?? "").trim();
          return raw ? Math.round(Number(raw) * scale) : null;
        };
        const payload = collection === "delivery-zones" ? {
          name: fields.get("name"),
          prefixes: String(fields.get("prefixes") ?? "").split(/\s+/).filter(Boolean),
          active: fields.has("active"),
          minimum: optionalNumber("minimum", 100),
          fee: optionalNumber("fee", 100),
          etaMinutes: optionalNumber("etaMinutes"),
        } : value;
        await api(`${collection}${id ? `/${encodeURIComponent(id)}` : ""}${suffix}`, id ? "PATCH" : "POST", payload);
        setEditor(""); setEditId(""); await loadRows();
      }); }}>{collection === "delivery-zones" ? <DeliveryZoneFields initial={JSON.parse(editor) as Row}/> :
        <label>Record fields (JSON)<TextArea rows={10} value={editor} onChange={event => setEditor(event.target.value)} /></label>}
        <Button type="submit" isDisabled={busy}>Save record</Button>{" "}
        {editId && <Button variant="danger" isDisabled={busy} onPress={() => { if (window.confirm("Delete this record?")) void run(async () => { await api(`${collection}/${encodeURIComponent(editId)}${suffix}`, "DELETE"); setEditor(""); await loadRows(); }); }}>Delete</Button>}
      </form> : <Button onPress={() => { setEditId(""); setEditor(JSON.stringify(defaults[collection] ?? { name: "" }, null, 2)); }}>Add record</Button>}
    </Card.Content></Card>}
    {tab === "support" && <Card><Card.Content>
      {supportReference && <p>Order {supportReference}{" "}
        <Button size="sm" variant="ghost" onPress={() => setSupportReference("")}>{orderText("Show all tickets")}</Button>
      </p>}
      {ticketsStatus === "loading" && <p role="status">{orderText("Loading support tickets…")}</p>}
      {ticketsStatus === "error" && <div role="alert">
        {orderText("Could not refresh support tickets.")}{" "}<Button size="sm" variant="secondary" onPress={() => void loadSupport()}>{orderText("Try again")}</Button>
      </div>}
      {ticketsStatus === "ready" && visibleTickets.length === 0 && <p role="status">{orderText(supportReference ? "No support tickets for this order." : "No support tickets.")}</p>}
      <ul>{visibleTickets.map(row => <li key={row.id}><Button size="sm" variant="secondary" onPress={() => chooseTicket(row.id)}>{String(row.reference || row.id)} · {String(row.status)}</Button></li>)}</ul>
      {selectedTicket && <form key={ticket} onSubmit={event => {
        event.preventDefault(); const form = event.currentTarget; const data = new FormData(form);
        void run(async () => { await api(`support/${encodeURIComponent(ticket)}`, "PATCH", { status: data.get("status"), text: data.get("reply") }); form.reset(); await loadSupport(); });
      }}><ol>{(Array.isArray(selectedTicket.messages) ? selectedTicket.messages : []).map((message, index) => <li key={index}>{String(message.by)}: {String(message.text)}{message.attachment && <a download href={`/api/v1/${role}/support/attachments/${encodeURIComponent(message.attachment.id)}`}>{message.attachment.name}</a>}</li>)}</ol>
        <label>Reply<TextArea name="reply" /></label><label>Status <select name="status" defaultValue={String(selectedTicket.status)}><option value="open">Open</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option></select></label>
        <Button type="submit" isDisabled={busy}>Update ticket</Button>
      </form>}
    </Card.Content></Card>}
    {tab === "transactions" && <>{connect?.enabled && <p>{connect.ready ? "Stripe payouts connected" : <Button isDisabled={busy} onPress={() => void run(async () => {
      const { url } = await api<{ url: string }>("connect", "POST", {}); window.location.assign(url);
    })}>Set up Stripe payouts</Button>}</p>}
      <ul className="commerce-list">{orders.map(order => <li key={order.reference}><span>{order.reference}<small>{statusText(order.paymentStatus)}</small></span><strong>{money(order.total)}</strong></li>)}</ul>{!orders.length && <p>No transactions yet.</p>}</>}
    {tab === "reports" && !report && !error && <p role="status">Loading sales report…</p>}
    {tab === "reports" && report && <Card><Card.Content>
      <h2>Sales by day</h2><p>{report.from} – {report.through} (UTC)</p>
      {report.daily.length ? <table><thead><tr><th>Date</th><th>Orders</th><th>Payments</th><th>Refunds</th></tr></thead>
        <tbody>{report.daily.map(day => <tr key={day.day}><td>{day.day}</td><td>{day.orders}</td><td>{money(day.net)}</td><td>{money(day.refunded)}</td></tr>)}</tbody></table> : <p>No orders in this period.</p>}
    </Card.Content></Card>}
    {tab === "team" && owner && <Card><Card.Content>
      <form onSubmit={event => {
        event.preventDefault(); const form = event.currentTarget; const data = Object.fromEntries(new FormData(form));
        void run(async () => {
          const result = await api<{ delivered: boolean; oneTimePassword?: string }>("team", "POST", data);
          setInviteMessage(result.delivered ? "Invitation emailed" : `One-time password: ${result.oneTimePassword ?? "Unavailable"}`);
          setTeam(await api<TeamMember[]>("team")); form.reset();
        });
      }}>
        <label>Name<Input name="name" required maxLength={100} /></label><label>Email<Input name="email" required type="email" /></label>
        <label>Role <select name="role">{teamRoles.map(name => <option key={name}>{name}</option>)}</select></label>
        <Button type="submit" isDisabled={busy}>Invite team member</Button>
      </form>
      {inviteMessage && <p role="status">{inviteMessage}</p>}
      {team.map(member => <form key={`${member.id}-${member.role}-${member.active}`} onSubmit={event => {
        event.preventDefault(); const data = new FormData(event.currentTarget);
        void run(async () => {
          await api("team", "POST", { id: member.id, role: data.get("role"), active: data.has("active") });
          setTeam(await api<TeamMember[]>("team"));
        });
      }}><p>{member.name} · {member.email}</p>
        <label>Role <select name="role" defaultValue={member.role}>{teamRoles.map(name => <option key={name}>{name}</option>)}</select></label>
        <label><input name="active" type="checkbox" defaultChecked={Boolean(member.active)} /> Active</label>
        <Button size="sm" type="submit" isDisabled={busy}>Save access</Button>
      </form>)}
    </Card.Content></Card>}
    </div>
    {tab === "orders" && role === "business" && staffRole !== "kitchen" && <CourierDispatch/>}
    </div></main></div>;
}
