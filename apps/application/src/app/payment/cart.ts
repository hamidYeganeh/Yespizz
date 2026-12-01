import { maxBasketLines, maxLineQuantity } from "../../lib/basket-limits";
import { menu } from "../menu/[id]/catalog";

export type Basket = Record<string, number>;
export type ConfiguredLine = { key: string; id: string; name: string; quantity: number; unitPrice: number; size?: string; toppings: string[]; removed: string[] };
export const configuredBasketKey = "yespizz-basket-lines";

export function readConfiguredBasket(): ConfiguredLine[] {
  try {
    const lines: unknown = JSON.parse(localStorage.getItem(configuredBasketKey) ?? "[]");
    return Array.isArray(lines) ? lines.filter(line => line && typeof line.id === "string" && typeof line.key === "string"
      && Number.isSafeInteger(line.quantity) && line.quantity > 0 && Array.isArray(line.toppings) && Array.isArray(line.removed)) : [];
  }
  catch { return []; }
}

export function saveConfiguredBasket(lines: ConfiguredLine[]) {
  localStorage.setItem(configuredBasketKey, JSON.stringify(lines));
  window.dispatchEvent(new Event("storage"));
}

export function addConfiguredLine(line: Omit<ConfiguredLine, "key">, replaceKey?: string) {
  return addConfiguredLines([line], replaceKey);
}

export function addConfiguredLines(lines: Omit<ConfiguredLine, "key">[], replaceKey?: string) {
  const items = readConfiguredBasket();
  const originalLength = items.length;
  if (replaceKey) {
    const previous = items.findIndex(item => item.key === replaceKey);
    if (previous === -1) return "missing";
    items.splice(previous, 1);
  }
  for (const line of lines) {
    const key = JSON.stringify([line.id, line.size, [...line.toppings].sort(), [...line.removed].sort()]);
    const index = items.findIndex(item => item.key === key);
    const quantity = (items[index]?.quantity ?? 0) + line.quantity;
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1 || quantity > maxLineQuantity) return "limit";
    if (index === -1) items.push({ ...line, key });
    else items[index] = { ...line, key, quantity };
  }
  if (items.length > originalLength && countBasketLines(readBasket(), items) > maxBasketLines) return "line-limit";
  saveConfiguredBasket(items);
  return "saved";
}
export function countBasketLines(simple: Basket, configured: ConfiguredLine[]) {
  return Object.values(simple).filter(quantity => quantity > 0).length + configured.length;
}

export function readBasket(): Basket {
  try {
    const stored = JSON.parse(localStorage.getItem("yespiz-basket") || "{}");
    return Object.fromEntries(
      menu.map(({ id }) => [
        id,
        Number.isSafeInteger(stored?.[id]) && stored[id] > 0 ? stored[id] : 0,
      ]),
    );
  } catch {
    return {};
  }
}
