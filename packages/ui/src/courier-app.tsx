"use client";
import { useEffect, useRef, useState } from "react";
import { Navigation, Phone, Package, Route } from "lucide-react";
import { ProgressRing } from "./courier-ring";
import { orderStatusLabel } from "./order-status";
type Job = ReturnType<typeof import("./couriers").jobs>[number];

const german: Readonly<Record<string, string>> = {
  "End shift": "Schicht beenden",
  "Loading shift…": "Schicht wird geladen …",
  "Start your shift": "Schicht starten",
  "Restaurant shift code": "Schichtcode des Restaurants",
  "Activate shift": "Schicht aktivieren",
  "Active shift": "Aktive Schicht",
  "Current route": "Aktuelle Route",
  "Active delivery": "Aktive Lieferung",
  "No assigned deliveries": "Keine zugewiesenen Lieferungen",
  "New orders will appear here when your restaurant dispatches them.": "Neue Bestellungen erscheinen hier, sobald dein Restaurant sie zuteilt.",
  "Awaiting pickup": "Wartet auf Abholung",
  "Delivery destination": "Lieferziel",
  "Delivery notes": "Zustellhinweise",
  "Estimated delivery": "Voraussichtliche Zustellung",
  "Destination map": "Karte zum Lieferziel",
  "Navigate": "Route öffnen",
  "Call": "Anrufen",
  "Confirm pickup": "Abholung bestätigen",
  "Confirm delivery": "Zustellung bestätigen",
  "Live travel time is unavailable.": "Die Live-Fahrzeit ist derzeit nicht verfügbar.",
  "Last location update": "Letzte Standortmeldung",
  "This location is out of date.": "Der Standort ist nicht mehr aktuell.",
  "Stop sharing location": "Standortfreigabe beenden",
  "Share courier location": "Standort teilen",
  "Delivery": "Lieferung",
  "Courier": "Kurier",
  "Could not confirm this action. Check the delivery status before trying again.": "Diese Aktion konnte nicht bestätigt werden. Prüfe den Lieferstatus, bevor du es erneut versuchst.",
  "Connection unavailable.": "Verbindung nicht verfügbar.",
  "Location sharing stopped. Reconnect and tap End shift again.": "Standortfreigabe beendet. Stelle die Verbindung wieder her und tippe erneut auf Schicht beenden.",
  "Trying to reconnect…": "Verbindung wird wiederhergestellt …",
  "Try again": "Erneut versuchen",
  "Location is unavailable on this device.": "Der Standort ist auf diesem Gerät nicht verfügbar.",
  "Location shared.": "Standort geteilt.",
  "Location could not be sent. Retrying.": "Standort konnte nicht gesendet werden. Erneuter Versuch.",
  "Location sharing stopped because this delivery is no longer available.": "Die Standortfreigabe wurde beendet, weil diese Lieferung nicht mehr verfügbar ist.",
  "Could not get a location fix. Retrying.": "Standort konnte nicht ermittelt werden. Erneuter Versuch.",
  "Location is unavailable. Check your device permissions and try again.": "Standort nicht verfügbar. Prüfe die Standortberechtigung und versuche es erneut.",
  "Location sharing is paused until the connection returns.": "Standortfreigabe pausiert, bis die Verbindung wiederhergestellt ist.",
  "Invalid or expired code.": "Ungültiger oder abgelaufener Code.",
  "Ask your restaurant for a new shift code.": "Bitte dein Restaurant um einen neuen Schichtcode.",
  "Order unavailable.": "Bestellung nicht verfügbar.",
  "Refresh the order.": "Aktualisiere die Bestellung.",
  "This request could not be completed.": "Die Anfrage konnte nicht abgeschlossen werden.",
};

export default function CourierApp(){
  const [language, setLanguage] = useState("en");
  useEffect(() => {
    const saved = localStorage.getItem("yespizz-courier-language");
    setLanguage(saved === "de" || (!saved && navigator.language.startsWith("de")) ? "de" : "en");
  }, []);
  const t = (message: string) => language === "de" ? german[message] ?? message : message;
  const deliveryStatus = (stage: Job["stage"]) => stage === "ready" ? t("Awaiting pickup") : orderStatusLabel(stage, language === "de");
  const [jobs,setJobs]=useState<Job[]|null>(null),[loading,setLoading]=useState(true);
  const [code,setCode]=useState(""),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [route,setRoute]=useState(false),[selected,select]=useState("");
  const viewHeading = useRef<HTMLHeadingElement>(null);
  const focusView = useRef(false);
  useEffect(() => {
    if (!focusView.current) return;
    focusView.current = false;
    viewHeading.current?.focus();
  }, [route]);
  function showRoute(next: boolean) {
    if (next === route) return;
    focusView.current = true;
    setRoute(next);
  }
  const [mapReference, setMapReference] = useState<string>();
  const [sharedReference, setSharedReference] = useState<string>();
  const [connectionLost, setConnectionLost] = useState(false);
  const [locationStatus, setLocationStatus] = useState("");
  const sequence=useRef(0);
  const actionInFlight = useRef(false);
  const refreshController = useRef<AbortController | null>(null);
  async function refresh(force = false){
    if (!navigator.onLine || (refreshController.current && !force)) return;
    refreshController.current?.abort();
    const controller = new AbortController();
    refreshController.current = controller;
    const version=++sequence.current;
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
      const response=await fetch("/api/courier",{cache:"no-store",signal});
      if(response.status!==401 && !response.ok)throw Error("Cannot load deliveries.");
      const data=response.ok?await response.json():null;
      if (response.ok && !Array.isArray(data)) throw Error("Invalid delivery list.");
      if (sequence.current === version) {
        setJobs(data);
        if (response.status === 401) {
          setSharedReference(undefined);
          setMapReference(undefined);
          setLocationStatus("");
          select("");
          setRoute(false);
        }
        setConnectionLost(false);
      }
    } catch {
      if (version === sequence.current) setConnectionLost(true);
    }
    finally {
      if (version === sequence.current) {
        refreshController.current = null;
        setLoading(false);
      }
    }
  }
  useEffect(() => {
    const reload = () => void refresh();
    const reconnect = () => void refresh(true);
    const disconnect = () => {
      sequence.current++;
      refreshController.current?.abort();
      refreshController.current = null;
      setLoading(false);
      setConnectionLost(true);
    };
    if (navigator.onLine) reload();
    else disconnect();
    const timer = setInterval(reload, 4000);
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", disconnect);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", disconnect);
      sequence.current++;
      refreshController.current?.abort();
      refreshController.current = null;
    };
  }, []);
  async function act(action:string,reference?:string){
    if (actionInFlight.current) return;
    const online = navigator.onLine;
    if (action === "logout" || (action === "deliver" && online)) {
      setSharedReference(undefined);
      setMapReference(undefined);
      setLocationStatus("");
    }
    if (!online) {
      setError(action === "logout" ? "Location sharing stopped. Reconnect and tap End shift again." : "Connection unavailable.");
      return;
    }
    actionInFlight.current = true;
    setBusy(true);setError("");
    try{
      const response=await fetch("/api/courier",{method:"POST",signal:AbortSignal.timeout(8000),headers:{"Content-Type":"application/json"},body:JSON.stringify({action,reference,code:code.trim()})}).catch(() => null);

      if (!response) {
        setError("Could not confirm this action. Check the delivery status before trying again.");
        await refresh(true);
        return;
      }
      if(!response.ok)throw Error((await response.json().catch(() => null))?.error ?? "Connection unavailable.");
      setCode("");await refresh(true);
    } catch(e){setError(e instanceof Error?e.message:"Connection unavailable.");} finally{
      actionInFlight.current = false;
      setBusy(false);
    }
  }
  const job=jobs?.find(o=>o.reference===selected)??jobs?.[0];
  const deliveryReference = job?.stage === "out_for_delivery" ? job.reference : undefined;
  const sharing = Boolean(deliveryReference && sharedReference === deliveryReference);
  useEffect(() => {
    if (!sharing || !deliveryReference || connectionLost) return;
    if (!navigator.geolocation) {
      setLocationStatus("Location is unavailable on this device.");
      setSharedReference(undefined);
      return;
    }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    function update() {
      navigator.geolocation.getCurrentPosition(async ({ coords }) => {
        if (controller.signal.aborted || !navigator.onLine) return;
        try {
          const response = await fetch("/api/courier", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "location", reference: deliveryReference, lat: coords.latitude, lng: coords.longitude }),
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
          });
          if (controller.signal.aborted) return;
          if (response.status === 401 || response.status === 409) {
            setSharedReference(undefined);
            setLocationStatus("Location sharing stopped because this delivery is no longer available.");
            void refresh(true);
            return;
          }
          if (!response.ok) throw new Error("Location update failed.");
          setLocationStatus("Location shared.");
          void refresh(true);
        } catch {
          if (!controller.signal.aborted) setLocationStatus("Location could not be sent. Retrying.");
        }
        if (!controller.signal.aborted) timer = setTimeout(update, 30000);
      }, failure => {
        if (controller.signal.aborted) return;
        if (failure.code === failure.PERMISSION_DENIED) {
          setLocationStatus("Location is unavailable. Check your device permissions and try again.");
          setSharedReference(undefined);
        } else {
          setLocationStatus("Could not get a location fix. Retrying.");
          timer = setTimeout(update, 30000);
        }
      }, { timeout: 10000, maximumAge: 10000 });
    }
    update();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [connectionLost, deliveryReference, sharing]);
  const point=job?.address.point;
  const address=job && [job.address.line,job.address.unit,job.address.postalCode,job.address.city].filter(Boolean).join(", ");
  const destination=point?[point.lat,point.lng].join(","):address??"";
  return <main className="courier-shell" lang={language === "de" ? "de-AT" : "en"}><header><strong>Yespizz <small>{t("Courier")}</small></strong><label><select aria-label="Language / Sprache" value={language} onChange={event => {
      setLanguage(event.target.value);
      localStorage.setItem("yespizz-courier-language", event.target.value);
    }}><option value="en">English</option><option value="de">Deutsch</option></select></label>{jobs&&<button disabled={busy} onClick={()=>act("logout")}>{t("End shift")}</button>}</header>
    {error&&<p id="courier-action-error" role="alert">{t(error)}{error === "Invalid or expired code." && <> {t("Ask your restaurant for a new shift code.")}</>}</p>}
    {connectionLost && <section className="courier-connection">
      <p role="status">{t("Connection unavailable.")} {t("Trying to reconnect…")}</p>
      <button type="button" onClick={() => void refresh(true)}>{t("Try again")}</button>
    </section>}
    {loading?<p role="status">{t("Loading shift…")}</p>:!jobs?(connectionLost ? null : <form onSubmit={e=>{e.preventDefault();void act("login");}}><span className="courier-icon"><Package/></span><h1>{t("Start your shift")}</h1><label>{t("Restaurant shift code")}<input required autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} aria-invalid={error === "Invalid or expired code."} aria-describedby={error === "Invalid or expired code." ? "courier-action-error" : undefined} value={code} onChange={e=>{setCode(e.target.value);if(error === "Invalid or expired code.")setError("");}}/></label><button className="primary" disabled={busy}>{t("Activate shift")}</button></form>):<>
    <section className="courier-summary"><ProgressRing value={jobs.length} total={3}/><div><small>{t("Active shift")}</small><h1 ref={viewHeading} tabIndex={-1}>{route?t("Current route"):t("Active delivery")}</h1></div></section>
    {!job?<article className="courier-empty"><span className="courier-icon"><Package/></span><h2>{t("No assigned deliveries")}</h2><p>{t("New orders will appear here when your restaurant dispatches them.")}</p></article>:route?<section>{jobs.map((o,i)=><button className="courier-stop" key={o.reference} onClick={()=>{select(o.reference);setLocationStatus("");showRoute(false);}}><b>{i+1}</b><span>{o.address.line}<small>{deliveryStatus(o.stage)}</small></span></button>)}</section>:<>
    <article>
      <small role="status">{deliveryStatus(job.stage)}</small>
      <h2>{address}</h2>
      <small>{job.reference} · {new Intl.NumberFormat(language === "de" ? "de-AT" : "en-AT", { style: "currency", currency: job.currency }).format(job.total / 100)}</small>
      {job.deliveryEstimate && <p>{t("Estimated delivery")}{" "}
        <time dateTime={job.deliveryEstimate}>{new Intl.DateTimeFormat(language === "de" ? "de-AT" : "en-AT", {
          dateStyle: "short", timeStyle: "short", timeZone: "Europe/Vienna",
        }).format(new Date(job.deliveryEstimate))}</time>
      </p>}
      {job.address.deliveryNotes && <aside className="courier-notes"><strong>{t("Delivery notes")}</strong><p>{job.address.deliveryNotes}</p></aside>}
      {job.stage === "out_for_delivery" && <nav>
        <a href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`} target="_blank" rel="noreferrer"><Navigation/>{t("Navigate")}</a>
        {job.phone && <a href={"tel:" + job.phone}><Phone/>{t("Call")}</a>}
      </nav>}
    </article>
    {point && job.stage === "out_for_delivery" && <details key={job.reference}
      onToggle={event => setMapReference(event.currentTarget.open ? job.reference : undefined)}>
      <summary>{t("Destination map")}</summary>
      {mapReference === job.reference && <iframe title={t("Delivery destination")} loading="lazy" referrerPolicy="no-referrer"
        src={`https://www.openstreetmap.org/export/embed.html?bbox=${point.lng-.009},${point.lat-.006},${point.lng+.009},${point.lat+.006}&layer=mapnik&marker=${point.lat},${point.lng}`} />}
    </details>}
    </>}
    {deliveryReference && <section>
      <button aria-pressed={sharing} disabled={connectionLost && !sharing}
        onClick={() => { setLocationStatus(""); setSharedReference(sharing ? undefined : deliveryReference); }}>
        {sharing ? t("Stop sharing location") : t("Share courier location")}
      </button>
      <p role="status">{connectionLost && sharing
        ? t("Location sharing is paused until the connection returns.")
        : t(locationStatus)}</p>
      {job?.routingAvailable === false && <p>{t("Live travel time is unavailable.")}</p>}
      {job?.locationUpdatedAt && <p>
        {t("Last location update")}{" "}
        <time dateTime={job.locationUpdatedAt}>{new Intl.DateTimeFormat(language === "de" ? "de-AT" : "en-AT", {
          timeStyle: "short", timeZone: "Europe/Vienna",
        }).format(new Date(job.locationUpdatedAt))}</time>
        {Date.now() - Date.parse(job.locationUpdatedAt) > 120_000 && <> · {t("This location is out of date.")}</>}
      </p>}
    </section>}
    <div className="courier-toolbar">
      {job && !route && <button disabled={busy || connectionLost} className="primary"
        onClick={() => void act(job.stage === "ready" ? "pickup" : "deliver", job.reference)}>
        {job.stage === "ready" ? t("Confirm pickup") : t("Confirm delivery")}
      </button>}
      <footer className="courier-tabs"><button aria-pressed={!route} onClick={()=>showRoute(false)}><Package/>{t("Delivery")}</button><button aria-label={t("Current route")} aria-pressed={route} onClick={()=>{setMapReference(undefined);showRoute(true);}}><Route/>{t("Current route")}</button></footer>
    </div></>}
  </main>;
}
