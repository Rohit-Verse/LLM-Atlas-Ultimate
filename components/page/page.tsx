"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { Header } from "@/components/workbench/header";
import { useScrollMemory } from "@/lib/hooks/use-page-scroll";
import { cn } from "@/lib/utils";

/** A page in the frame: the bar, then a column that scrolls under it. */
export function Page({
  title,
  hint,
  bar,
  heading,
  about,
  tools,
  narrow,
  children,
  className,
}: {
  /** In the bar. Short: the page's name in the menu. */
  title: string;
  hint?: React.ReactNode;
  /** Buttons at the right of the bar. */
  bar?: React.ReactNode;
  /** The page's own title, large. */
  heading?: React.ReactNode;
  /** One sentence under it. */
  about?: React.ReactNode;
  /** Controls beside the heading that change what the whole page shows. */
  tools?: React.ReactNode;
  /** For reading, rather than for looking things up. */
  narrow?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const scroll = useScrollMemory(usePathname());
  return (
    <>
      <Header title={title} hint={hint}>
        {bar}
      </Header>
      <div ref={scroll} data-page-scroll className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className={cn("mx-auto w-full px-4 pb-16 pt-1 sm:px-8", narrow ? "max-w-[51.5rem]" : "max-w-[70.25rem]", className)}>
          {heading && <Heading about={about} tools={tools}>{heading}</Heading>}
          {children}
        </div>
      </div>
    </>
  );
}

/** A page's title, what the page is for, and the controls that change all of it. */
export function Heading({ children, about, tools }: { children: React.ReactNode; about?: React.ReactNode; tools?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end gap-x-4 gap-y-3.5">
      <div className="min-w-0 flex-[1_1_20rem]">
        <h1 className="font-display text-headline text-balance">{children}</h1>
        {about && <p className="mt-1.5 max-w-[60ch] text-pretty text-body text-soft">{about}</p>}
      </div>
      {tools && <div className="flex flex-wrap items-center gap-2 max-sm:w-full">{tools}</div>}
    </div>
  );
}
