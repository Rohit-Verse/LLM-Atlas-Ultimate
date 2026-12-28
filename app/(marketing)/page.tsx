import { unstable_cache } from "next/cache";
import { AskBox } from "@/components/home/ask-box";
import { Hero } from "@/components/home/hero";
import { Rings } from "@/components/home/rings";
import { AppPiece, ArrivalsPiece, RankPiece, SideBySide } from "@/components/home/pieces";
import { MenuLink } from "@/components/nav/app-link";
import { Picture } from "@/components/news/picture";
import { Plans } from "@/components/pricing/plans";
import { Button } from "@/components/ui/button";
import { checkoutEnabled } from "@/lib/billing/checkout";
import { pricingPageEnabled } from "@/lib/billing/plans";
import { getCatalogSnapshot } from "@/lib/catalog/store";
import { homeModels, homeStories, leaders, named, newest } from "@/lib/home/data";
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

function Section({ title, text, href, action, flip, children }: { title: string; text: string; href: string; action: string; /** The piece on the left. */ flip?: boolean; children: React.ReactNode }) {
  return (
    <section className={cn(WIDE, "grid items-center gap-8 lg:gap-20", flip ? "lg:grid-cols-[minmax(0,1.15fr)_minmax(0,.85fr)]" : "lg:grid-cols-[minmax(0,.85fr)_minmax(0,1.15fr)]")}>
      <div className={cn(flip && "lg:order-2")}>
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
  const stories = homeStories(news.articles);
  /** Before the first sync nothing is rated yet, and a chart of nothing says nothing. */
  const rated = models.length > 4;
  return (
    <>
      <Hero models={models} named={named(models)} fresh={newest(catalog.models, 3)} />

      {rated && (
      <Section title="Answers you can move" text="Atlas looks up real scores and prices, then puts a working answer in front of you. Drag the price and the ranking follows." href="/chat" action="Ask in Chat">
        <RankPiece models={models} />
      </Section>
      )}

      {rated && (
        <section className={WIDE}>
          <h2 className={H2}>Put three side by side</h2>
          <p className={cn(LEAD, "mb-10")}>One question, every answer. See which model is stronger and which costs less before you choose.</p>
          <SideBySide models={leaders(models)} />
        </section>
      )}

      <Section flip title="Ask for an app and use it" text="Code writes it, opens it in a browser beside you, and puts right what does not work. This one is running now. Press Start, or change how it looks." href="/code" action="Build one in Code">
        <AppPiece />
      </Section>

      {rated && (
      <section className={WIDE}>
        <h2 className={H2}>New models, as they arrive</h2>
        <p className={cn(LEAD, "mb-10 max-w-[60ch]")}>Each dot is a rated model on the day it came out, and the line is the best of them so far. Atlas checks for new models every day.</p>
        <ArrivalsPiece models={models} />
      </section>
      )}

      {stories.length > 0 && (
        <section className={WIDE}>
          <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
            <h2 className={H2}>In the news today</h2>
            <Button asChild className="shrink-0">
              <MenuLink href="/news">All stories</MenuLink>
            </Button>
          </div>
          <ul className="grid gap-x-6 gap-y-10 md:grid-cols-3">
            {stories.map((s) => (
              <li key={s.id}>
                <MenuLink href={`/news/${encodeURIComponent(s.id)}`} className="group block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
                  <Picture story={s} className="aspect-video" />
                  <h3 className="mt-4 line-clamp-3 text-pretty text-lg font-semibold leading-snug tracking-[-0.01em] group-hover:underline group-hover:underline-offset-4">{s.title}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {s.sourceName}, {new Date(s.publishedAt).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" })}
                  </p>
                </MenuLink>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Only where plans are sold: whoever runs Atlas for themselves has nothing to price. */}
      {pricingPageEnabled() && (
        <section id="pricing" className={cn(WIDE, "scroll-mt-14")}>
          <Plans
            checkout={checkoutEnabled()}
            heading={
              <>
                <h2 className={H2}>Pricing</h2>
                <MenuLink href="/pricing" className="mt-1.5 inline-block text-sm text-soft underline underline-offset-4 hover:text-foreground">
                  Everything the plans differ in
                </MenuLink>
              </>
            }
          />
        </section>
      )}

      <section className="relative isolate overflow-hidden px-4 py-24 md:py-40">
        <Rings className="absolute inset-0 -z-10 size-full" />
        <div className="mx-auto max-w-[42.5rem]">
          <h2 className={cn(H2, "mb-8 text-center")}>Start with a question</h2>
          <AskBox />
        </div>
      </section>
    </>
  );
}
