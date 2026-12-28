"use client";

import * as React from "react";
import { Menu } from "lucide-react";
import { BrandLockup } from "@/components/brand/logo";
import { MenuLink } from "@/components/nav/app-link";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { pricingPageEnabled } from "@/lib/billing/plans";
import { cn } from "@/lib/utils";

const LINKS = [
  { label: "Models", href: "/models" },
  { label: "News", href: "/news" },
  { label: "Learn", href: "/learn" },
  ...(pricingPageEnabled() ? [{ label: "Pricing", href: "/pricing" }] : []),
  { label: "Sign in", href: "/login" },
];

/** Lies on the landscape, and gets a ground of its own once the page moves under it. */
export function HomeHeader() {
  const start = React.useRef<HTMLSpanElement>(null);
  const [moved, setMoved] = React.useState(false);
  React.useEffect(() => {
    const seen = new IntersectionObserver(([e]) => setMoved(!e.isIntersecting));
    seen.observe(start.current!);
    return () => seen.disconnect();
  }, []);
  return (
    <>
    <span ref={start} aria-hidden className="absolute top-0 h-6 w-px" />
    <header data-keep className={cn("sticky top-0 z-40 transition-colors duration-200", moved && "bg-background")}>
      <div className="mx-auto flex h-[4.5rem] max-w-[96rem] items-center gap-1 px-4 sm:px-8 lg:px-16">
        <MenuLink href="/" className="shrink-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
          <BrandLockup size={26} />
        </MenuLink>
        <nav aria-label="Main" className="ml-auto hidden md:flex">
          {LINKS.map((l) => (
            <Button key={l.href} asChild variant="ghost" className="text-foreground">
              <MenuLink href={l.href}>{l.label}</MenuLink>
            </Button>
          ))}
        </nav>
        <ThemeToggle className="ml-auto md:ml-1" />
        <Button asChild variant="primary" className="ml-1">
          <MenuLink href="/chat">Open Atlas</MenuLink>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="Open menu" className="md:hidden">
              <Menu />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            {LINKS.map((l) => (
              <DropdownMenuItem key={l.href} asChild>
                <MenuLink href={l.href}>{l.label}</MenuLink>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
    </>
  );
}
