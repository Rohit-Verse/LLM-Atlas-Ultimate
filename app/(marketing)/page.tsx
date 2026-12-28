import { unstable_cache } from "next/cache";
import { Climb } from "@/components/home/climb";
import { Flight } from "@/components/home/flight";
import { Hero } from "@/components/home/hero";
import { RankPiece, SideBySide } from "@/components/home/pieces";
import { Rising } from "@/components/home/rising";
import { Stories } from "@/components/home/stories";
import { MenuLink } from "@/components/nav/app-link";
import { Button } from "@/components/ui/button";
import { checkoutEnabled } from "@/lib/billing/checkout";
import { pricingPageEnabled } from "@/lib/billing/plans";
import { getCatalogSnapshot } from "@/lib/catalog/store";
import { homeModels, homeStories, leaders, named, newest } from "@/lib/home/data";
import { TOTAL_LESSONS, TRACKS } from "@/lib/learn/curriculum";
import { getNewsSnapshot } from "@/lib/news/store";
import { cn } from "@/lib/utils";

// Made anew every ten minutes, from what is in store then. That is also what
// starts the next catalog sync once the snapshot is old.
export const revalidate = 600;

/**
 * A new version is built with the models of its bundle. That page is not one to
 * keep for ten minutes: what it reads here makes Next do it over at the next visit.
 */
const notForLong = unstable_cache(async () => true, ["home-not-for-long"], { revalidate: 5 });

const H2 = "font-display text-display-sm text-balance";
const LEAD = "mt-4 max-w-[46ch] text-pretty text-lg leading-relaxed text-soft";
const WIDE = "mx-auto max-w-[88rem] px-4 py-14 sm:px-8 md:py-20 lg:px-16 lg:py-[5.5rem]";

function Section({ title, text, href, action, children }: { title: string; text: string; href: string; action: string; children: React.ReactNode }) {
  return (
    <section className={cn(WIDE, "grid items-center gap-8 lg:grid-cols-[minmax(0,.85fr)_minmax(0,1.15fr)] lg:gap-20")}>
      <div>
        <h2 className={H2}>{title}</h2>
        <p className={cn(LEAD, "mb-7")}>{text}</p>
        <Button asChild size="lg">
          <MenuLink href={href}>{action}</MenuLink>
        </Button>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

export default async function HomePage() {
  const [catalog, news] = await Promise.all([getCatalogSnapshot(), getNewsSnapshot()]);
  if (catalog.origin === "baseline" || news.origin === "baseline") await notForLong();
  const models = homeModels(catalog.models);
  const stories = homeStories(news.articles, 7);
  /** Before the first sync nothing is rated yet, and a chart of nothing says nothing. */
  const rated = models.length > 4;
  const priced = pricingPageEnabled();
  return (
    <>
      <Hero models={models} named={named(models)} fresh={newest(catalog.models, 3)} />

      {rated && (
      <Section title="Answers you can move" text="Atlas looks up real scores and prices, then puts a working answer in front of you. Drag the price and the ranking follows." href="/chat" action="Ask in Chat">
        <RankPiece models={models} />
      </Section>
      )}

      <Flight rated={models.length} lessons={TOTAL_LESSONS} parts={TRACKS.length} priced={priced} heading={H2} lead={LEAD} />

      {rated && (
        <section className={WIDE}>
          <h2 className={H2}>Put three side by side</h2>
          <p className={cn(LEAD, "mb-10")}>One question, every answer. See which model is stronger and which costs less before you choose.</p>
          <SideBySide models={leaders(models)} />
        </section>
      )}

      {rated && (
        <section aria-labelledby="rising">
          <div className="mx-auto max-w-[96rem] px-4 pb-8 pt-14 sm:px-8 md:pt-20 lg:px-16 lg:pt-[5.5rem]">
            <h2 id="rising" className={H2}>
              Watch the summits rise
            </h2>
            <p className={cn(LEAD, "mb-7 max-w-[60ch]")}>Every rated model, on the day it came out. Higher is stronger, and Atlas checks for new ones every day.</p>
            <Button asChild size="lg">
              <MenuLink href="/models">See all models</MenuLink>
            </Button>
          </div>
          <Rising models={models} />
        </section>
      )}

      {stories.length > 0 && (
        <section className={WIDE}>
          <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className={H2}>The latest in AI</h2>
              <p className={LEAD}>From the makers themselves. Drag through the stories, open one, or ask about it.</p>
            </div>
            <Button asChild className="shrink-0">
              <MenuLink href="/news">All stories</MenuLink>
            </Button>
          </div>
          <Stories stories={stories} />
        </section>
      )}

      {/* Prices only where plans are sold: whoever runs Atlas for themselves has nothing to price. */}
      <Climb priced={priced} checkout={checkoutEnabled()} />
    </>
  );
}
