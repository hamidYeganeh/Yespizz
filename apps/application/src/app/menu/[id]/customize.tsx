"use client";

import { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { Icon } from "@repo/icons";
import { useRouter } from "next/navigation";
import { Button, Card, Input } from "@heroui/react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { maxLineQuantity } from "../../../lib/basket-limits";
import { addConfiguredLine, type ConfiguredLine } from "../../payment/cart";
import { catalogImage, catalogUnitPrice, useLiveCatalogState, type LiveItem } from "../live-catalog";
import { menu } from "./catalog";

const translatedIngredients = new Map(menu.flatMap(item => item.ingredients.map(ingredient => [String(ingredient), ingredient] as const)));

export function CustomizeDish({ id, fallback }: { id: string; fallback?: boolean }) {
  const de = useLocale().startsWith("de");
  const { items: entries, failed, retry } = useLiveCatalogState(true);
  const item = entries?.find(entry => entry.id === id);
  if (!item) return fallback ? <Card className="checkout-card"><Card.Content>
    <Link href="/menu">{de ? "Speisekarte" : "Menu"}</Link>
    {failed ? <>
      <p role="alert">{de ? "Das Gericht konnte nicht geladen werden." : "Could not load this dish."}</p>
      <Button variant="secondary" onPress={retry}>{de ? "Erneut versuchen" : "Try again"}</Button>
    </> : <p role="status">{entries ? (de ? "Gericht nicht verfügbar." : "Item unavailable.") :
      (de ? "Gericht wird geladen …" : "Loading item…")}</p>}
  </Card.Content></Card> : null;
  return <DishOptions item={item} standalone={Boolean(fallback)} connectionFailed={failed} retry={retry} />;
}

export function DishOptions({ item, standalone, connectionFailed, retry, editing, onDone }: {
  item: LiveItem; standalone: boolean; connectionFailed: boolean; retry: () => void;
  editing?: ConfiguredLine; onDone?: () => void;
}) {
  const [size, setSize] = useState(editing?.size ?? "");
  const [toppings, setToppings] = useState(editing?.toppings ?? []);
  const [removed, setRemoved] = useState(editing?.removed ?? []);
  const [quantity, setQuantity] = useState(String(editing?.quantity ?? 1));
  const [basketError, setBasketError] = useState<"missing" | "limit" | "line-limit" | null>(null);
  const fmt = useFormatter();
  const menuText = useTranslations("Application.menu");
  const de = useLocale().startsWith("de");
  const router = useRouter();
  const price = catalogUnitPrice(item, size, toppings);
  const image = standalone ? catalogImage(item) : undefined;
  const money = (cents: number) => fmt.number(cents / 100, { style: "currency", currency: "EUR" });
  function toggle(values: string[], value: string) { return values.includes(value) ? values.filter(current => current !== value) : [...values, value]; }
  const showOptions = Boolean(editing) || standalone || item.sizes.length > 0 || item.addOns.length > 0 || item.removable.length > 0;
  const staleOptions = (size && !item.sizes.some(option => option.id === size)) ||
    toppings.some(id => !item.addOns.some(option => option.id === id)) ||
    removed.some(ingredient => !item.removable.includes(ingredient));
  return <>
    {standalone && <>
      <nav className="dish-toolbar">
        <Link className="dish-back" href="/menu" aria-label={de ? "Speisekarte" : "Menu"}><Icon name="chevron-left" /></Link>
      </nav>
      <header className="dish-hero">
        {image && <Image className="dish-photo" src={image} width={280} height={280} sizes="(max-width: 417px) 59vw, 246px" loading="eager" alt="" />}
        <h1>{item.name ?? item.id}</h1>
        <p className="dish-live-price">{money(item.price)}</p>
      </header>
      {item.ingredients.length > 0 && <section className="dish-ingredients">
        <h2>{menuText("ingredients")}</h2>
        <ul className="category-tiles" tabIndex={0} aria-label={menuText("ingredients")}>{item.ingredients.map(ingredient => {
          const key = translatedIngredients.get(ingredient);
          return <li key={ingredient}>
            {key && <Image src={`/menu/ingredients/${key}.webp`} width={48} height={48} alt="" />}
            {key ? menuText(key) : ingredient}
          </li>;
        })}</ul>
      </section>}
    </>}
    <Card className={standalone ? "checkout-card dish-live-options" : "checkout-card"}><Card.Content>
    <p><strong>{de ? "Allergene" : "Allergens"}</strong>{" · "}
      {item.allergens.length ? item.allergens.join(", ") :
        (de ? "Keine Angaben verfügbar. Frage vor der Bestellung beim Restaurant nach." :
          "Information unavailable. Ask the restaurant before ordering.")}</p>
    {connectionFailed && <p role="alert">{de ? "Verfügbarkeit konnte nicht aktualisiert werden." : "Could not refresh availability."}{" "}
      <Button size="sm" variant="secondary" onPress={retry}>{de ? "Erneut versuchen" : "Try again"}</Button>
    </p>}
    {item.available ? (showOptions || staleOptions) && <form onSubmit={event => {
      event.preventDefault();
      if (connectionFailed || staleOptions) return;
      const count = Number(quantity);
      if (!Number.isInteger(count) || count < 1 || count > maxLineQuantity) return;
      const result = addConfiguredLine({ id: item.id, name: item.name ?? item.id, quantity: count, unitPrice: price, size: size || undefined, toppings, removed }, editing?.key);
      if (result !== "saved") {
        setBasketError(result);
        return;
      }
      if (onDone) onDone();
      else router.push("/payment");
    }}>
      {item.sizes.length > 0 && <label>{de ? "Größe" : "Size"}<select value={size} onChange={event => setSize(event.target.value)}><option value="">{de ? "Standard" : "Regular"}</option>{item.sizes.map(entry => <option key={entry.id} value={entry.id}>{entry.id} · {money(entry.price)}</option>)}</select></label>}
      {item.addOns.map(extra => <label key={extra.id}><input type="checkbox" checked={toppings.includes(extra.id)} onChange={() => setToppings(toggle(toppings, extra.id))} /> {extra.name ?? extra.id} +{money(extra.price)}</label>)}
      {item.removable.map(ingredient => <label key={ingredient}><input type="checkbox" checked={removed.includes(ingredient)} onChange={() => setRemoved(toggle(removed, ingredient))} /> {de ? "Ohne" : "Remove"} {ingredient}</label>)}
      <label>{de ? "Menge" : "Quantity"}<Input type="number" min={1} max={maxLineQuantity} required value={quantity} onChange={event => setQuantity(event.target.value)} /></label>
      {staleOptions && <p role="status">{de ? "Die Auswahl hat sich geändert." : "Some of your selections have changed."}{" "}
        <Button size="sm" type="button" variant="secondary" onPress={() => {
          if (!item.sizes.some(option => option.id === size)) setSize("");
          setToppings(values => values.filter(id => item.addOns.some(option => option.id === id)));
          setRemoved(values => values.filter(ingredient => item.removable.includes(ingredient)));
        }}>{de ? "Auswahl aktualisieren" : "Refresh selections"}</Button>
      </p>}
      {basketError === "line-limit" && <p role="alert">{de ? "Der Warenkorb ist voll." : "Your basket is full."}{" "}<Link href="/payment">{de ? "Warenkorb öffnen" : "Open basket"}</Link></p>}
      {basketError === "limit" && <p role="alert">{de ? `Maximal ${maxLineQuantity} Stück pro Auswahl im Warenkorb.` : `Your basket can hold up to ${maxLineQuantity} of each configuration.`}</p>}
      {basketError === "missing" && <p role="alert">{de ? "Dieser Artikel ist nicht mehr im Warenkorb." : "This item is no longer in the basket."}</p>}
      <Button type="submit" isDisabled={connectionFailed || Boolean(staleOptions) || basketError === "missing"}>
        {editing ? (de ? "Änderungen speichern" : "Save changes") : (de ? "In den Warenkorb" : "Add to basket")} · {money(price * Number(quantity || 1))}
      </Button>
    </form> : <p>{de ? "Derzeit nicht verfügbar" : "Currently unavailable"}</p>}
    </Card.Content></Card>
  </>;
}
