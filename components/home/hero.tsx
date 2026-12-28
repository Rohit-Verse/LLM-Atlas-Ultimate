"use client";

import * as React from "react";
import { AskBox } from "@/components/home/ask-box";
import { HeroMap } from "@/components/home/hero-map";
import { MenuLink } from "@/components/nav/app-link";
import { modelHref } from "@/lib/catalog/links";
import type { HomeModel } from "@/lib/home/data";

const IDEAS = ["Which open model is best under $1?", "Build a tip calculator", "Explain how attention works"];

export function Hero({ models, named, fresh }: { models: HomeModel[]; named: string[]; fresh: { id: string; name: string }[] }) {
  const words = React.useRef<HTMLDivElement>(null);
  return (
    <HeroMap models={models} named={named} words={words}>
      <div className="pointer-events-none relative mx-auto flex min-h-[48rem] max-w-[70rem] items-end px-4 pb-10 pt-6 sm:px-8 lg:min-h-[clamp(35rem,calc(100svh-7rem),42rem)] lg:items-center lg:py-10">
        <div ref={words} data-words className="pointer-events-auto w-full lg:max-w-[33.75rem]">
          <h1 className="font-display text-[2.625rem] leading-[1.03] tracking-[-0.022em] text-balance sm:text-[3.25rem] lg:text-[4rem]">Every AI model, on one map</h1>
          <p className="mb-6 mt-4 max-w-[44ch] text-pretty text-lg leading-relaxed text-soft">Ask a question, compare the answers, or build an app. It is free to start and needs no account.</p>
          <AskBox ideas={IDEAS} />
          {fresh.length > 0 && (
            <p className="mt-6 text-sm text-muted-foreground">
              Newest:{" "}
              {fresh.map((m, i) => (
                <React.Fragment key={m.id}>
                  {i > 0 && ", "}
                  <MenuLink href={modelHref(m.id)} className="text-soft underline-offset-4 hover:text-foreground hover:underline">
                    {m.name}
                  </MenuLink>
                </React.Fragment>
              ))}
            </p>
          )}
        </div>
      </div>
    </HeroMap>
  );
}
