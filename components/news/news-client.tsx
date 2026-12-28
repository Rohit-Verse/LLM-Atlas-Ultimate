"use client";

import * as React from "react";
import { ArrowUp, Search, WifiOff } from "lucide-react";
import { AppLink } from "@/components/nav/app-link";
import { Page } from "@/components/page/page";
import { Empty } from "@/components/page/states";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Toggle } from "@/components/ui/segmented";
import { useSurfaceContext } from "@/lib/agent/surface-context";
import { newsSurface } from "@/lib/agent/surface-summaries";
import { announce } from "@/lib/atlas-events";
import { getModelById } from "@/lib/catalog";
import { modelHref } from "@/lib/catalog/links";
import type { CatalogDiffEntry } from "@/lib/catalog/snapshot";
import { useFirstAddress } from "@/lib/hooks/use-address";
import { pageScroller } from "@/lib/hooks/use-page-scroll";
import { DEFAULT_FILTERS, parseNewsSearchParams, selectArticles, toNewsSearchParams } from "@/lib/news/select";
import { TOPIC_IDS, topicLabel } from "@/lib/news/topics";
import type { NewsFilterState, NewsSnapshot } from "@/lib/news/types";
import { useNewsStore } from "@/lib/store/news-store";
import { Ago } from "./ago";
import { DailyNews } from "./daily";
import { MoreFilters } from "./more-filters";
import { Cards, Lead, Rows } from "./story-list";
import { useNewsAutoSync } from "./use-news-auto-sync";

const MOST = 300;
const FEW = 20;
/** The first look for stories on a new server: how often, and for how long. */
const LOOK_MS = 4_000;
const LOOKS = 15;

/** What was on the page, for coming back from a story. The server sends only the top of the list. */
let kept: { news: NewsSnapshot; rows: number } | null = null;

async function readAll(was: NewsSnapshot): Promise<NewsSnapshot | null> {
  try {
    const res = await fetch(`/api/v1/news?limit=${MOST}`, { cache: "no-store" });
    const got = res.ok ? await res.json() : null;
    // Another server can answer than the one the page came from, and know less.
    return Array.isArray(got?.articles) && got.syncedAt >= was.syncedAt ? { ...was, ...got } : null;
  } catch {
    return null;
  }
}

interface Given {
  snapshot: NewsSnapshot;
  totalArticles: number;
  catalogDiff: readonly CatalogDiffEntry[];
}

/** The conditions are in the address, so that they can be sent to someone. */
export function NewsClientFromAddress(given: Given) {
  const address = useFirstAddress();
  const initial = React.useMemo(() => parseNewsSearchParams(address), [address]);
  return <NewsClient key={toNewsSearchParams(initial)} {...given} initial={initial} />;
}

export function NewsClient({ snapshot, totalArticles, catalogDiff, initial }: Given & { initial: NewsFilterState }) {
  const back = kept && kept.news.articles.length >= snapshot.articles.length ? kept : null;
  const [news, setNews] = React.useState(back?.news ?? snapshot);
  const [rows, setRows] = React.useState(back?.rows ?? FEW);
  const [filters, setFilters] = React.useState(initial);
  /** Newer than what is shown. Put there when it is asked for. */
  const [newer, setNewer] = React.useState<NewsSnapshot | null>(null);
  React.useEffect(() => {
    if (news.articles.length) kept = { news, rows };
  }, [news, rows]);

  const now = React.useRef(news);
  now.current = news;

  // The rest of the list, once the page is there.
  React.useEffect(() => {
    if (totalArticles <= now.current.articles.length) return;
    const get = () => void readAll(now.current).then((n) => n && setNews(n));
    const t = setTimeout(get, 300);
    return () => clearTimeout(t);
  }, [totalArticles]);

  const empty = news.articles.length === 0;
  const [gaveUp, setGaveUp] = React.useState(false);
  React.useEffect(() => {
    if (!empty) return;
    let looks = 0;
    const look = () => void readAll(now.current).then((n) => n?.articles.length && setNews(n));
    // At once: this page may be older than what the server has by now. Asking also starts its first round.
    look();
    const t = setInterval(() => {
      if (++looks >= LOOKS) {
        clearInterval(t);
        setGaveUp(true);
      }
      look();
    }, LOOK_MS);
    return () => clearInterval(t);
  }, [empty]);

  const { offline } = useNewsAutoSync({
    version: newer?.version ?? news.version,
    enabled: !empty,
    onNewer: () => void readAll(now.current).then((n) => n && setNewer(n)),
  });
  const fresh = React.useMemo(() => {
    if (!newer) return 0;
    const have = new Set(news.articles.map((a) => a.id));
    return newer.articles.filter((a) => a.lead && !have.has(a.id)).length;
  }, [newer, news]);
  const showNewer = () => {
    setNews(newer!);
    setNewer(null);
    pageScroller()?.scrollTo({ top: 0 });
    announce(`${fresh} new stories shown`);
  };

  // ── What is shown ──────────────────────────────────────────────────────────

  const saved = useNewsStore((s) => s.saved);
  const read = useNewsStore((s) => s.read);
  const prune = useNewsStore((s) => s.prune);
  React.useEffect(() => {
    if (news.articles.length >= Math.min(totalArticles, MOST) && news.articles.length) prune(new Set(news.articles.map((a) => a.id)));
  }, [news.articles, totalArticles, prune]);
  const savedIds = React.useMemo(() => new Set(saved), [saved]);
  const readIds = React.useMemo(() => new Set(read), [read]);

  const set = React.useCallback((patch: Partial<NewsFilterState>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setRows(FEW);
  }, []);
  const clear = () => set(DEFAULT_FILTERS);
  React.useEffect(() => {
    const q = toNewsSearchParams(filters);
    const to = q ? `/news?${q}` : "/news";
    // The address only: the server has nothing to add to it.
    if (window.location.pathname === "/news" && `${window.location.pathname}${window.location.search}` !== to) window.history.replaceState(null, "", to);
  }, [filters]);

  const query = React.useDeferredValue(filters.query);
  const found = React.useMemo(() => selectArticles({ articles: news.articles, clusters: news.clusters, filters: { ...filters, query }, saved: savedIds }), [news, filters, query, savedIds]);
  const topics = TOPIC_IDS.filter((t) => found.topicCounts[t] || filters.topics.includes(t));

  const { lead, cards, rest } = React.useMemo(() => {
    const all = found.articles;
    const pictured = all.filter((a) => a.image?.url).slice(0, 4);
    const [lead, ...cards] = pictured.length ? pictured : all;
    const shown = pictured.length ? pictured : all.slice(0, 1);
    return { lead, cards: pictured.length === 4 ? cards : [], rest: all.filter((a) => (pictured.length === 4 ? !shown.includes(a) : a !== lead)) };
  }, [found]);

  useSurfaceContext(newsSurface({ matched: found.articles.length, total: found.total, topics: filters.topics, query: filters.query, verifiedOnly: filters.verifiedOnly, savedOnly: filters.savedOnly }));

  // ── By keyboard ────────────────────────────────────────────────────────────

  const search = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable], [role=dialog]")) return;
      if (e.key === "/") {
        e.preventDefault();
        return search.current?.focus();
      }
      const links = [...document.querySelectorAll<HTMLElement>("[data-page-scroll] [data-story]")];
      const at = links.indexOf(document.activeElement as HTMLElement);
      if (e.key === "j" || e.key === "k") {
        e.preventDefault();
        const to = links[at < 0 ? 0 : Math.max(0, Math.min(links.length - 1, at + (e.key === "j" ? 1 : -1)))];
        to?.focus({ preventScroll: true });
        to?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "s" && at >= 0) {
        const id = links[at].dataset.story!;
        announce(useNewsStore.getState().saved.includes(id) ? "Removed from saved" : "Saved");
        useNewsStore.getState().toggleSaved(id);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const changes = catalogDiff.filter((c) => getModelById(c.modelId)).slice(0, 6);

  return (
    <Page
      title="News"
      heading="News"
      about={
        empty ? (
          "What changed in AI."
        ) : (
          <>
            What changed in AI, checked against {news.stats.sourcesOk || news.sources.length} sources.{" "}
            {offline ? "You are offline, so this is how it was " : "Updated "}
            <Ago iso={news.syncedAt} />.
          </>
        )
      }
      bar={<DailyNews />}
      tools={
        !empty && (
          <div className="relative w-full sm:w-60">
            <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input ref={search} type="search" value={filters.query} onChange={(e) => set({ query: e.target.value })} aria-label="Find a story" placeholder="Find a story" className="pl-9" />
          </div>
        )
      }
    >
      {empty ? (
        gaveUp ? (
          <Empty icon={WifiOff} title="No source could be reached" actions={<Button onClick={() => window.location.reload()}>Look again</Button>}>
            Atlas reads the news from its sources directly. This server may have no way out to the internet.
          </Empty>
        ) : (
          <div role="status" aria-label="Reading the sources for the first time">
            <Waiting />
            <p className="mt-6 text-sm text-muted-foreground">Reading the sources for the first time. This takes about a minute.</p>
          </div>
        )
      ) : (
        <>
          <div className="no-scrollbar -mx-4 mb-5 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
            <Toggle on={!filters.topics.length} onClick={() => set({ topics: [] })}>
              All
            </Toggle>
            {topics.map((t) => (
              <Toggle key={t} on={filters.topics.includes(t)} onClick={() => set({ topics: filters.topics.includes(t) ? filters.topics.filter((x) => x !== t) : [...filters.topics, t] })}>
                {topicLabel(t)}
              </Toggle>
            ))}
            <MoreFilters filters={filters} set={set} sources={news.sources} counts={found.sourceCounts} onClear={clear} />
          </div>

          {fresh > 0 && (
            <div className="sticky top-2 z-10 mb-4 flex justify-center">
              <Button size="sm" onClick={showNewer} className="rounded-full border-action bg-surface hover:bg-surface-2">
                <ArrowUp /> Show {fresh} new {fresh === 1 ? "story" : "stories"}
              </Button>
            </div>
          )}

          {!lead ? (
            <Empty title={filters.savedOnly && !saved.length ? "Nothing saved yet" : "No story like that"} actions={<Button onClick={clear}>Clear the conditions</Button>}>
              {filters.savedOnly && !saved.length ? "Open a story and press Save to find it here again." : "Take a condition away, or search for something else."}
            </Empty>
          ) : (
            <>
              <Lead story={lead} />
              {cards.length > 0 && <Cards stories={cards} />}
              {rest.length > 0 && <Rows stories={rest.slice(0, rows)} read={readIds} />}
              {rest.length > rows && (
                <Button className="mt-4" onClick={() => setRows(rows + 40)}>
                  Show more
                </Button>
              )}
            </>
          )}

          {changes.length > 0 && !toNewsSearchParams(filters) && (
            <section className="mt-12">
              <h2 className="mb-2 text-lg font-semibold">Changed in the list of models</h2>
              <ul className="border-t border-border">
                {changes.map((c) => (
                  <li key={`${c.kind}${c.modelId}`} className="border-b border-border">
                    <AppLink href={modelHref(c.modelId)} className="-mx-2.5 flex min-h-11 items-center gap-4 rounded-lg px-2.5 py-2 transition-colors hover:bg-surface-2">
                      <span className="min-w-0 flex-1 truncate font-medium">{getModelById(c.modelId)!.name}</span>
                      <span className="shrink-0 text-sm text-muted-foreground">{changed(c)}</span>
                    </AppLink>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </Page>
  );
}

function changed(c: CatalogDiffEntry): string {
  if (c.kind === "new_model") return "New";
  if (c.kind === "deprecation") return "No longer offered";
  const prices = c.detail.match(/\$[\d.]+/g);
  return prices?.length === 2 ? `${prices[0]} to ${prices[1]} per million tokens` : "New price";
}

/** The shape of the page, while there is nothing in it. */
export function Waiting() {
  return (
    <div aria-hidden>
      <div className="mb-8 grid items-center gap-6 md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <Skeleton className="h-52 rounded-xl md:h-[18.75rem]" />
        <div className="grid gap-3">
          <Skeleton className="h-7" />
          <Skeleton className="h-7 w-3/4" />
          <Skeleton className="h-4" />
          <Skeleton className="h-4 w-1/2" />
        </div>
      </div>
      <div className="grid gap-5 sm:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-36 rounded-xl" />
        ))}
      </div>
    </div>
  );
}
