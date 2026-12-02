"use client";
import { ScrollFade } from "@animate-ui/react/primitives/effects/scroll-fade";
import { RatingStar } from "../../components/rating-star";
import { PageTransitionShared } from "../../components/page-transition";
import { SlidingNumber } from "@animate-ui/react/primitives/texts/sliding-number";
import { Icon } from "@repo/icons";
import Image from "next/image";
import Link from "next/link";

import { useTranslations } from "next-intl";
import { Card } from "@heroui/react/card";
import { PizzaPreview } from "./pizza-preview";
import { offers } from "../menu-filters";
import { menu, type MenuItem } from "./catalog";
import { DishCarousel, OrderControls, Recommendation } from "./controls";
import { DishOptions } from "./customize";
import { catalogImage, useLiveCatalogState } from "../live-catalog";
import { LiveReviews } from "./reviews/live-reviews";




export function DishDetail({ item }: { item: MenuItem }) {
  const t = useTranslations("Application.menu");
  const id = item.id;
  const offline = process.env.NEXT_PUBLIC_YESPIZ_OFFLINE === "1";
  const { items, failed, retry } = useLiveCatalogState(true);
  const live = items?.find(entry => entry.id === id);
  const ingredients = live?.ingredients ?? (offline ? item.ingredients : []);
  const known = menu.flatMap(entry => [...entry.ingredients]);
  const reviewKeys = ["review1", "review2", "review3"] as const;
  const reviewers = ["Henry, Arthur", "Esther", "Sofia"];
  return (
    <OrderControls key={item.id} item={item}>
      <PizzaPreview item={item} image={live && catalogImage(live)} ingredients={ingredients} promo={offline && Boolean(offers[id]?.promo)} previewToppings>
        {(offline || live) && <div className="dish-score">
          <span className="dish-score-star"><RatingStar /></span>{" "}
          <SlidingNumber number={live?.rating ?? item.rating} decimalPlaces={1} padStart />{" "}
          (<SlidingNumber number={live?.ratingCount ?? item.ratings} padStart />)
        </div>}
        <h1><PageTransitionShared name={`dish-${id}-name`}>{live?.name ?? t(item.key)}</PageTransitionShared></h1>
        <p className="t-stagger-line t-stagger-line--2">{t(`${item.key}Description`)}</p>
        <dl className="pizza-facts">
          <div><dt>{t("crust")}</dt><dd>{t("crisp")}</dd></div>
          <div><dt>{t("flavor")}</dt><dd>{t(item.ingredients[0] === "freshBasil" ? "herbal" : "spiced")}</dd></div>
        </dl>
      </PizzaPreview>
      <section className="dish-ingredients">
        <h2>{t("ingredients")}</h2>
        <ScrollFade orientation="horizontal" size={18}><ul className="category-tiles" tabIndex={0} aria-label={t("ingredients")}>
          {ingredients.map(ingredient => { const key = known.find(value => value === ingredient); return <li key={ingredient}>{key && <Image src={`/menu/ingredients/${key}.webp`} width={48} height={48} alt="" />}{key ? t(key) : ingredient}</li>; })}
        </ul></ScrollFade>
      </section>
      {live && <DishOptions item={live} standalone={false} connectionFailed={failed} retry={retry} />}
      {offline ? <section aria-label={t("reviews")} className="dish-reviews">
        <Link className="review-summary" href={`/menu/${item.id}/reviews`} aria-label={t("reviewTitle")}>
          <strong>
            <i><RatingStar /></i>{" "}
            <PageTransitionShared name={`review-score-${id}`}>
              <SlidingNumber number={live?.rating ?? item.rating} decimalPlaces={1} padStart inView />
            </PageTransitionShared>
          </strong>
          <span>
            {t.rich("reviewers", {
              count: item.ratings,
              b: () => <b><PageTransitionShared name={`review-count-${id}`}>
                <SlidingNumber number={live?.ratingCount ?? item.ratings} padStart inView />
              </PageTransitionShared></b>,
            })}
          </span>
          <div className="portraits">
            {reviewers.map((name, i) => (
              <Image key={name} className="review-portrait"
                src={`/menu/reviewer-${i + 1}.webp`}
                width={28}
                height={28}
                alt=""
              />
            ))}
          </div>
          <span aria-hidden="true"><Icon name="chevron-right" /></span>
        </Link>
        <DishCarousel label={t("reviews")}>
          {reviewers.map((name, i) => (
            <Card className="review-card" key={name}>
              <div className="review-author">
                <Image
                  src={`/menu/reviewer-${i + 1}.webp`}
                  width={32}
                  height={32}
                  alt=""
                />
                <b>{name}</b>
                <strong>
                  <i><RatingStar /></i>{" "}
                  <SlidingNumber number={live?.rating ?? item.rating} decimalPlaces={1} padStart inView />
                </strong>
              </div>
              <Card.Content>{t(reviewKeys[i])}</Card.Content>
              <small>{t("days", { count: 8 - i })}</small>
            </Card>
          ))}
        </DishCarousel>
      </section> : <LiveReviews item={id} compact />}
      <Recommendation currentId={id} />
    </OrderControls>
  );
}

