"use client";

import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

export function NativePushNavigation() {
  const router = useRouter();
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let disposed = false;
    let listener: PluginListenerHandle | undefined;
    void PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
      const reference: unknown = notification.data?.reference;
      if (!disposed && typeof reference === "string" &&
          /^FIT[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(reference)) {
        router.push(`/orders/${encodeURIComponent(reference)}`);
      }
    }).then(handle => {
      if (disposed) return handle.remove();
      listener = handle;
    }).catch(() => {});
    return () => {
      disposed = true;
      void listener?.remove().catch(() => {});
    };
  }, [router]);
  return null;
}
