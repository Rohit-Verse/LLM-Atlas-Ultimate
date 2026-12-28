/**
 * What the home page shows of the catalog and the news, cut down to what it
 * draws: the page is for people who have nothing of Atlas in their browser yet.
 */

import { blendedPrice, isSelectable, modelScore, type CatalogModel } from "@/lib/catalog";
import { heroLabels, heroName } from "@/lib/catalog/hero-labels";
import { liveScore } from "@/lib/news/rank";
import type { NewsArticle } from "@/lib/news/types";

export interface HomeModel {
  id: string;
  name: string;
  maker: string;
  score: number;
  /** Dollars per million tokens, three parts input to one part output. */
  price: number;
  open: boolean;
  date: string;
  /** Tokens it can read at once. */
  reads: number;
}

/** Every model with a score and a price, the best first. */
export function homeModels(models: readonly CatalogModel[]): HomeModel[] {
  return models
    .filter((m) => isSelectable(m) && modelScore(m) !== undefined && blendedPrice(m) > 0)
    .map((m) => ({
      id: m.id,
      name: m.name,
      maker: m.provider,
      score: modelScore(m)!,
      price: blendedPrice(m),
      open: m.license === "open",
      date: m.releaseDate,
      reads: m.contextWindow,
    }))
    .sort((a, b) => b.score - a.score || a.price - b.price);
}

/** The strongest model of each of the makers that lead. */
export function leaders(models: readonly HomeModel[], count = 3): HomeModel[] {
  const from = new Set<string>();
  return models.filter((m) => !from.has(m.maker) && from.add(m.maker)).slice(0, count);
}

/** The newest release of each big lab, newest first, rated or not. */
export function newest(models: readonly CatalogModel[], count = 5, now = Date.now()): { id: string; name: string; date: string }[] {
  return heroLabels(models, { count, now }).flatMap((label) => {
    const m = models
      .filter((x) => isSelectable(x) && heroName(x.name) === label && Date.parse(x.releaseDate) <= now)
      .sort((a, b) => Date.parse(b.releaseDate) - Date.parse(a.releaseDate))[0];
    return m ? [{ id: m.id, name: label, date: m.releaseDate }] : [];
  });
}

/** Whose names stand on the map before anybody points at it: the best one, then the newest. */
export function named(models: readonly HomeModel[], count = 9): string[] {
  const recent = [...models].sort((a, b) => Date.parse(b.date) - Date.parse(a.date) || b.score - a.score);
  return [...new Set([models[0]?.id, ...recent.map((m) => m.id)].filter((x): x is string => !!x))].slice(0, count);
}

export type HomeStory = Pick<NewsArticle, "id" | "title" | "image" | "sourceName" | "publishedAt">;

/** The stories that matter most today, with a picture, and no two from one publisher. */
export function homeStories(articles: readonly NewsArticle[], count = 3, now = Date.now()): HomeStory[] {
  const from = new Set<string>();
  return [...articles]
    .filter((a) => a.image?.url)
    .sort((a, b) => liveScore(b, now) - liveScore(a, now))
    .filter((a) => !from.has(a.sourceName) && from.add(a.sourceName))
    .slice(0, count)
    .map(({ id, title, image, sourceName, publishedAt }) => ({ id, title, image, sourceName, publishedAt }));
}
