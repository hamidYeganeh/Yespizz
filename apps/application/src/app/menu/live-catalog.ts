"use client";

import { useEffect, useState } from "react";
import { commerceApi } from "@/lib/commerce-client";

export type LiveItem = { id: string; name?: string; price: number; available: boolean; image?: string; ingredients: string[]; allergens: string[];
  category?: string; rating: number; ratingCount: number;
  sizes: { id: string; price: number }[]; addOns: { id: string; name?: string; price: number }[]; removable: string[] };

export function catalogUnitPrice(item: LiveItem, size: string | undefined, toppings: string[]) {
  const base = item.sizes.find(option => option.id === size)?.price ?? item.price;
  return item.addOns.reduce((total, option) => total + (toppings.includes(option.id) ? option.price : 0), base);
}

export function catalogImage(item: LiveItem) {
  return item.image && /^\/menu\/(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.(?:avif|jpe?g|png|webp)$/i.test(item.image)
    ? item.image : undefined;
}

export function useLiveCatalogState(autoRefresh = false) {
  const [items, setItems] = useState<LiveItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_YESPIZ_OFFLINE === "1") return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      clearTimeout(timer);
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]);
        const venues = await commerceApi<{ owner: string; accepting: boolean }[]>("restaurants", "GET", undefined, signal);
        const venue = venues.find(item => item.accepting) ?? venues[0];
        const value = venue ? await commerceApi<LiveItem[]>(`restaurants/${encodeURIComponent(venue.owner)}/menu`, "GET", undefined, signal) : [];
        if (!Array.isArray(value)) throw new Error("Invalid catalog response");
        if (!controller.signal.aborted) { setItems(value); setFailed(false); }
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      } finally {
        loading = false;
        if (!controller.signal.aborted && autoRefresh) timer = setTimeout(load, 30_000);
      }
    }
    void load();
    window.addEventListener("online", load);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("online", load);
    };
  }, [attempt, autoRefresh]);
  return { items, failed, retry: () => setAttempt(value => value + 1) };
}

export function useLiveCatalog() {
  return useLiveCatalogState().items;
}
