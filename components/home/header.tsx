"use client";

import { Menu } from "lucide-react";
import { BrandLockup } from "@/components/brand/logo";
import { AppLink } from "@/components/nav/app-link";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { pricingPageEnabled } from "@/lib/billing/plans";

const LINKS = [
  { label: "Models", href: "/models" },
  { label: "News", href: "/news" },
  { label: "Learn", href: "/learn" },
  ...(pricingPageEnabled() ? [{ label: "Pricing", href: "/pricing" }] : []),
  { label: "Sign in", href: "/login" },
];

export function HomeHeader() {
  return (
    <header className="sticky top-0 z-40 bg-background">
      <div className="mx-auto flex h-[3.75rem] max-w-[70rem] items-center gap-1 px-4 sm:px-8">
        <AppLink href="/" className="shrink-0 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
          <BrandLockup size={26} />
        </AppLink>
        <nav aria-label="Main" className="ml-auto hidden md:flex">
          {LINKS.map((l) => (
            <Button key={l.href} asChild variant="ghost">
              <AppLink href={l.href}>{l.label}</AppLink>
            </Button>
          ))}
        </nav>
        <ThemeToggle className="ml-auto border-transparent bg-transparent md:ml-1" />
        <Button asChild className="ml-1">
          <AppLink href="/chat">Open Atlas</AppLink>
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
                <AppLink href={l.href}>{l.label}</AppLink>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
