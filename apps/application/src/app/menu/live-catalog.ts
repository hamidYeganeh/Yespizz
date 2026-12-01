"use client";

import { useEffect, useState } from "react";
import { commerceApi } from "@/lib/commerce-client";

export type LiveItem = { id: string; name?: string; price: number; available: boolean; image?: string; ingredients: string[]; allergens: string[];
  category?: string; rating: number; ratingCount: number;
  sizes: { id: string; price: number }[]; addOns: { id: string; name?: string; price: number }[]; removable: string[] };

export function useLiveCatalogState(autoRefresh = false) {
  const [items, setItems] = useState<LiveItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_YESPIZ_OFFLINE === "1") return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const venues = await commerceApi<{ owner: string; accepting: boolean }[]>("restaurants");
        const venue = venues.find(item => item.accepting) ?? venues[0];
        const value = venue ? await commerceApi<LiveItem[]>(`restaurants/${encodeURIComponent(venue.owner)}/menu`) : [];
        if (live) { setItems(value); setFailed(false); }
      } catch {
        if (live) setFailed(true);
      } finally {
        if (live && autoRefresh) timer = setTimeout(load, 30_000);
      }
    }
    void load();
    return () => { live = false; clearTimeout(timer); };
  }, [attempt, autoRefresh]);
  return { items, failed, retry: () => { setFailed(false); setAttempt(value => value + 1); } };
}

export function useLiveCatalog() {
  return useLiveCatalogState().items;
}
