"use client";

import { Button, Input } from "@heroui/react";
import { useFormatter, useLocale } from "next-intl";
import { useRef, useState } from "react";
import { commerceApi } from "@/lib/commerce-client";

type Availability = { minimum: number; fee: number; etaMinutes: number; scheduledAt: string | null } |
  { unavailable: true };

export function HomeDelivery() {
  const german = useLocale().startsWith("de");
  const fmt = useFormatter();
  const [postalCode, setPostalCode] = useState("");
  const [result, setResult] = useState<Availability | null>(null);
  const [pending, setPending] = useState(false);
  const checking = useRef(false);
  const [failed, setFailed] = useState(false);
  const money = (cents: number) => fmt.number(cents / 100, { style: "currency", currency: "EUR" });

  return <details className="home-delivery">
    <summary>{german ? "Lieferung zur Postleitzahl prüfen" : "Check delivery to your postcode"}</summary>
    <form onSubmit={async event => {
      event.preventDefault();
      if (checking.current) return;
      checking.current = true;
      setPending(true);
      setResult(null);
      setFailed(false);
      try {
        const availability = await commerceApi<Availability>(`delivery/availability?postalCode=${encodeURIComponent(postalCode)}`,
          "GET", undefined, AbortSignal.timeout(8000));
        if (!availability || (!("unavailable" in availability) &&
            ![availability.minimum, availability.fee, availability.etaMinutes].every(Number.isFinite))) {
          throw new Error("Invalid delivery availability response");
        }
        setResult(availability);
      } catch { setFailed(true); }
      finally { checking.current = false; setPending(false); }
    }}>
      <label>{german ? "Postleitzahl" : "Postcode"}
        <Input autoComplete="postal-code" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required
          disabled={pending} value={postalCode} onChange={event => {
            setPostalCode(event.target.value);
            setResult(null);
            setFailed(false);
          }}/>
      </label>
      <Button type="submit" isDisabled={pending}>{german ? "Prüfen" : "Check"}</Button>
    </form>
    {failed && <p role="alert">{german ? "Lieferung konnte nicht geprüft werden. Versuche es erneut." : "Could not check delivery. Try again."}</p>}
    <div role="status">
      {pending && <p>{german ? "Lieferung wird geprüft …" : "Checking delivery…"}</p>}
      {result && ("unavailable" in result ?
        <p>{german ? "Derzeit sind keine Lieferzeiten für diese Postleitzahl verfügbar." : "No delivery times are currently available for this postcode."}</p> :
        <dl>
          <dt>{german ? "Liefergebühr" : "Delivery fee"}</dt><dd>{money(result.fee)}</dd>
          <dt>{german ? "Mindestbestellwert" : "Minimum order"}</dt><dd>{money(result.minimum)}</dd>
          <dt>{german ? "Früheste Lieferung" : "Earliest delivery"}</dt>
          <dd>{result.scheduledAt ? fmt.dateTime(new Date(result.scheduledAt), { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Vienna" }) :
            german ? `Ca. ${result.etaMinutes} Minuten` : `About ${result.etaMinutes} minutes`}</dd>
        </dl>)}
    </div>
  </details>;
}
