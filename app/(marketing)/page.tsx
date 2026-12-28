import { AskBox } from "@/components/home/ask-box";
import { Hero } from "@/components/home/hero";
import { AppPiece, ArrivalsPiece, RankPiece } from "@/components/home/pieces";
import { MenuLink } from "@/components/nav/app-link";
import { Picture } from "@/components/news/picture";
import { Plans } from "@/components/pricing/plans";
import { Button } from "@/components/ui/button";
import { checkoutEnabled } from "@/lib/billing/checkout";
import { pricingPageEnabled } from "@/lib/billing/plans";
import { getCatalogSnapshot } from "@/lib/catalog/store";
import { homeModels, homeStories, named, newest } from "@/lib/home/data";
import { getNewsSnapshot } from "@/lib/news/store";
import { cn } from "@/lib/utils";

// Made anew every ten minutes, from what is in store then. That is also what
// starts the next catalog sync once the snapshot is old. A new version begins with
// the models of its bundle, so this is how long until it shows those of today.
export const revalidate = 600;

const H2 = "font-display text-[1.875rem] leading-[1.15] tracking-[-0.015em] text-balance md:text-[2.375rem]";
const WIDE = "mx-auto max-w-[70rem] px-4 py-14 sm:px-8 md:py-20";

function Section({ title, text, href, action, flip, children }: { title: string; text: string; href: string; action: string; /** The piece on the left. */ flip?: boolean; children: React.ReactNode }) {
  return (
    <section className={cn(WIDE, "grid items-center gap-6 lg:gap-14", flip ? "lg:grid-cols-[minmax(0,1.15fr)_minmax(0,.85fr)]" : "lg:grid-cols-[minmax(0,.85fr)_minmax(0,1.15fr)]")}>
      <div className={cn(flip && "lg:order-2")}>
        <h2 className={H2}>{title}</h2>
        <p className="mb-5 mt-3.5 text-pretty text-lg leading-relaxed text-soft">{text}</p>
        <Button asChild>
          <MenuLink href={href}>{action}</MenuLink>
        </Button>
      </div>
      <div className="min-w-0">{children}</div>
    </section>
  );
}

export default async function HomePage() {
  const [catalog, news] = await Promise.all([getCatalogSnapshot(), getNewsSnapshot()]);
  const models = homeModels(catalog.models);
  const stories = homeStories(news.articles);
  /** Before the first sync nothing is rated yet, and a chart of nothing says nothing. */
  const rated = models.length > 4;
  return (
    <>
      <Hero models={models} named={named(models)} fresh={newest(catalog.models, 3)} />

      {rated && (
      <Section title="Answers you can use, not just read" text="Atlas looks things up, shows what it did, and puts a working chart, table or app in the answer. Move the slider to try one." href="/chat" action="Ask in Chat">
        <RankPiece models={models} />
      </Section>
      )}

      <Section flip title="Ask for an app and watch it run" text="Code writes it, opens it in a browser beside you, and puts right what does not work. This one runs right here. Try a change." href="/code" action="Build one in Code">
        <AppPiece />
      </Section>

      {rated && (
      <section className={WIDE}>
        <h2 className={H2}>New models, as they arrive</h2>
        <p className="mb-6 mt-3 max-w-[60ch] text-pretty text-lg leading-relaxed text-soft">Each dot is a rated model on the day it came out, and the line is the best of them so far. Atlas checks for new models every day.</p>
        <ArrivalsPiece models={models} />
      </section>
      )}

      {stories.length > 0 && (
        <section className={WIDE}>
          <div className="mb-5 flex items-baseline justify-between gap-4">
            <h2 className={H2}>In the news today</h2>
            <Button asChild variant="ghost" className="shrink-0">
              <MenuLink href="/news">All stories</MenuLink>
            </Button>
          </div>
          <ul className="grid gap-x-5 gap-y-8 md:grid-cols-3">
            {stories.map((s) => (
              <li key={s.id}>
                <MenuLink href={`/news/${encodeURIComponent(s.id)}`} className="group block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
                  <Picture story={s} className="h-48" />
                  <h3 className="mt-3 line-clamp-3 text-pretty text-base font-medium leading-snug group-hover:underline group-hover:underline-offset-4">{s.title}</h3>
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

      <section className="border-t border-border px-4 py-16 md:py-24">
        <div className="mx-auto max-w-[42.5rem]">
          <h2 className="mb-6 text-center font-display text-[2.125rem] leading-[1.1] tracking-[-0.02em] text-balance md:text-[2.875rem]">Start with a question</h2>
          <AskBox />
        </div>
      </section>
    </>
  );
}
