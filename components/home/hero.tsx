"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { AskBox } from "@/components/home/ask-box";
import { MenuLink } from "@/components/nav/app-link";
import { modelHref } from "@/lib/catalog/links";
import type { HomeModel } from "@/lib/home/data";

const Land = dynamic(() => import("@/components/relief/land").then((m) => m.Land), { ssr: false });
/** The same models as contour lines, where the landscape cannot be drawn. */
const HeroMap = dynamic(() => import("@/components/home/hero-map").then((m) => m.HeroMap), { ssr: false });

const IDEAS = ["Which open model is best under $1?", "Build a tip calculator", "Explain how attention works"];

export function Hero({ models, named, fresh }: { models: HomeModel[]; named: string[]; fresh: { id: string; name: string }[] }) {
  const words = React.useRef<HTMLDivElement>(null);
  const [works, setWorks] = React.useState(true);
  return (
    <section className="relative isolate -mt-[4.5rem] overflow-hidden">
      <div className="absolute inset-0 -z-10">{works ? <Land models={models} view="home" onWorks={setWorks} className="max-[899px]:top-auto max-[899px]:h-[max(27rem,62vw)]" /> : <div className="absolute inset-0 max-[899px]:top-auto max-[899px]:h-[max(21rem,54vw)]"><HeroMap models={models} named={named} words={words} /></div>}</div>
      {works && <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-r from-background/90 via-background/60 via-35% to-transparent to-60% max-[899px]:hidden" />}
      <div className="pointer-events-none mx-auto flex max-w-[96rem] px-4 pb-[max(21rem,54vw)] pt-24 sm:px-8 min-[900px]:min-h-[max(100svh,42rem)] min-[900px]:items-center min-[900px]:pb-12 lg:px-16">
        <div ref={words} data-words data-keep className="pointer-events-auto w-full max-w-[42.5rem]">
          <h1 className="font-display text-display-md text-balance max-sm:text-[11.6vw]">Every AI model, on one map</h1>
          <p className="mb-7 mt-5 max-w-[36ch] text-pretty text-lg leading-normal text-soft xl:text-xl">Ask a question, compare the answers, or build an app. Free to start, no account.</p>
          <div className="max-w-[39rem]">
            <AskBox ideas={IDEAS} />
          </div>
          {fresh.length > 0 && (
            <p className="mt-6 text-sm text-soft">
              Newest:{" "}
              {fresh.map((m, i) => (
                <React.Fragment key={m.id}>
                  {i > 0 && ", "}
                  <MenuLink href={modelHref(m.id)} className="font-medium text-foreground underline-offset-4 hover:underline">
                    {m.name}
                  </MenuLink>
                </React.Fragment>
              ))}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
