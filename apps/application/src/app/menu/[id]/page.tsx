import { notFound } from "next/navigation";
import { menu } from "./catalog";
import { CustomizeDish } from "./customize";
import { DishDetail } from "./dish-detail";
import { LiveReviews } from "./reviews/live-reviews";
import "../../category-tiles.css";
import "./menu.css";
export default async function MenuPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const item = menu.find((entry) => entry.id === id);
  if (!item) {
    if (process.env.NEXT_PUBLIC_YESPIZ_OFFLINE === "1" || !/^[a-zA-Z0-9_-]{1,80}$/.test(id)) notFound();
    return <main className="dish"><CustomizeDish key={id} id={id} fallback /><LiveReviews item={id} compact /></main>;
  }
  return <DishDetail key={id} item={item} />;
}

export async function generateStaticParams() { return menu.map(({id}) => ({id})); }
