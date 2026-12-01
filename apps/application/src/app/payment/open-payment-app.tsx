"use client";

import { Capacitor } from "@capacitor/core";
import { useEffect, useState } from "react";

export function OpenPaymentApp({ reference, outcome, german }: {
  reference: string;
  outcome: "return" | "cancelled";
  german: boolean;
}) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const mobile = /android|iphone|ipad|ipod/i.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    setShow(mobile && !Capacitor.isNativePlatform());
  }, []);
  if (!show || !/^FIT[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(reference)) return null;
  const query = new URLSearchParams({ reference, outcome });
  return <p><a href={`com.yespiz.application://payment/return?${query}`}>
    {german ? "In der Yespizz-App öffnen" : "Open in the Yespizz app"}
  </a></p>;
}
