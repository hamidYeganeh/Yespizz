"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useFormatter, useLocale } from "next-intl";
import { Button } from "@heroui/react";
import { commerceApi } from "@/lib/commerce-client";
import { orderStatusLabel } from "@repo/ui/order-status";
import { Capacitor } from "@capacitor/core";
import { confirmNativePushRegistration, disconnectNativePush, enableNativePush, hasNativePushRegistration } from "@/lib/native-push";

type Notice = { id: string; reference: string; stage: string; at: string; read: boolean };

export function LiveNotices() {
  const [items, setItems] = useState<Notice[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState("");
  const [native, setNative] = useState(false);
  const [changingPush, setChangingPush] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const german = useLocale().startsWith("de");
  const fmt = useFormatter();
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
    const storedRegistration = hasNativePushRegistration();
    setPushEnabled(storedRegistration);
    if (storedRegistration) {
      setChangingPush(true);
      void confirmNativePushRegistration(signal).then(registered => {
        if (!controller.signal.aborted) setPushEnabled(registered);
      }).catch(() => {}).finally(() => {
        if (!controller.signal.aborted) setChangingPush(false);
      });
    }
    return () => controller.abort();
  }, []);
  useEffect(() => {
    setNative(Capacitor.isNativePlatform());
    let active = true;
    function load() {
      commerceApi<Notice[]>("me/notifications").then(data => {
        if (active) { setItems(data.sort((a, b) => b.at.localeCompare(a.at))); setLoadError(""); }
      }).catch(() => { if (active) setLoadError(german ? "Mitteilungen konnten nicht geladen werden." : "Could not load notifications."); });
    }
    load();
    const timer = setInterval(load, 15000);
    return () => { active = false; clearInterval(timer); };
  }, [german]);
  return <>{native && <Button isDisabled={changingPush} variant="secondary" onPress={async () => {
    setChangingPush(true);
    setMessage("");
    try {
      if (pushEnabled) {
        await disconnectNativePush();
        setMessage(german ? "Push-Mitteilungen deaktiviert" : "Push notifications disabled");
      } else {
        await enableNativePush();
        setMessage(german ? "Push-Mitteilungen aktiviert" : "Push notifications enabled");
      }
    } catch {
      setMessage(german ? "Push-Einstellung konnte nicht geändert werden. Prüfe die Verbindung und die Geräteberechtigung."
        : "Could not change push notifications. Check your connection and device permissions.");
    } finally {
      setPushEnabled(hasNativePushRegistration());
      setChangingPush(false);
    }
  }}>{pushEnabled ? (german ? "Push-Mitteilungen deaktivieren" : "Disable push notifications")
    : (german ? "Push-Mitteilungen aktivieren" : "Enable push notifications")}</Button>}
    <p role="status">{loadError || message || (items && !items.length ? german ? "Keine Benachrichtigungen" : "No notifications" : "")}</p>
    <ul className="notice-list">{items?.map(item => <li className="py-4" key={item.id}>
      <Link href={`/orders/${encodeURIComponent(item.reference)}`}><strong>{orderStatusLabel(item.stage, german)}</strong><small>{item.reference}</small></Link>
      <p>{fmt.dateTime(new Date(item.at), { timeZone: "Europe/Vienna", dateStyle: "short", timeStyle: "short" })}</p>
      {!item.read && <Button size="sm" variant="secondary" onPress={() => void commerceApi(`me/notifications/${encodeURIComponent(item.id)}`, "PATCH", {})
        .then(() => setItems(previous => previous?.map(row => row.id === item.id ? { ...row, read: true } : row) ?? null))
        .catch(error => setMessage(error.message))}>{german ? "Als gelesen markieren" : "Mark as read"}</Button>}
    </li>)}</ul></>;
}
