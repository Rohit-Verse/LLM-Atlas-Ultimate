"use client";

import * as React from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useTheme } from "next-themes";
import { useMounted } from "@/lib/hooks/use-media-query";
import { Compass, KeyRound, LifeBuoy, MessagesSquare, Moon, PanelLeft, SquarePen, SquareTerminal, Sun, type LucideIcon } from "lucide-react";
import { AccountMenu } from "@/components/auth/account-menu";
import { AtlasMark, Wordmark } from "@/components/brand/logo";
import { AppLink } from "@/components/nav/app-link";
import { QuotaMeter } from "@/components/quota/quota-meter";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import { pricingPageEnabled } from "@/lib/billing/plans";
import { MODULE_GROUPS, modulesByGroup } from "@/lib/modules";
import { useKeysStore } from "@/lib/store/keys-store";
import { useUIStore } from "@/lib/store/ui-store";
import type { Surface } from "@/lib/workbench/store";
import { cn } from "@/lib/utils";

const TestPlanSwitcher = dynamic(
  () => import("@/components/billing/test-plan-switcher").then((m) => m.TestPlanSwitcher),
  { ssr: false },
);

const SURFACES: { id: Surface; label: string; href: string; icon: LucideIcon }[] = [
  { id: "chat", label: "Chat", href: "/chat", icon: MessagesSquare },
  { id: "code", label: "Code", href: "/code", icon: SquareTerminal },
];

/**
 * The list beside Chat and Code: which of the two, start something new, what
 * was there before, and the account. The rest of Atlas is one menu away
 * instead of sixteen rows long.
 */
export function SideNav({
  surface,
  newLabel,
  newHref,
  onNew,
  links,
  children,
}: {
  surface: Surface;
  newLabel: string;
  /** Where "new" goes, for opening it in another tab. */
  newHref: string;
  onNew: () => void;
  /** Rows under "new": Search, Projects… */
  links?: React.ReactNode;
  /** What was there before. */
  children: React.ReactNode;
}) {
  const toggleNav = useUIStore((s) => s.toggleNav);
  const closeDrawer = useUIStore((s) => s.setMobileNavOpen);

  return (
    <nav aria-label="Atlas" className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-2 pl-4 pr-2">
        <Link href="/" className="flex min-w-0 items-center gap-2 rounded-lg" aria-label="Atlas home">
          <AtlasMark size={22} />
          <Wordmark className="text-sm" />
        </Link>
        <IconButton
          label="Hide sidebar"
          keys="Ctrl+B"
          className="ml-auto hidden lg:grid"
          onClick={toggleNav}
        >
          <PanelLeft />
        </IconButton>
      </div>

      <div className="mx-3 mb-2 grid grid-cols-2 gap-0.5 rounded-xl bg-surface-2 p-0.5">
        {SURFACES.map((s) => {
          const on = s.id === surface;
          return (
            <AppLink
              key={s.id}
              href={s.href}
              aria-current={on ? "page" : undefined}
              className={cn(
                "flex h-8 items-center justify-center gap-1.5 rounded-[0.6rem] text-sm transition-colors",
                on ? "bg-background font-medium text-foreground shadow-hairline" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <s.icon className="size-4" aria-hidden />
              {s.label}
            </AppLink>
          );
        })}
      </div>

      <div className="shrink-0 space-y-px px-2">
        <a
          href={newHref}
          onClick={(e) => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
            e.preventDefault();
            closeDrawer(false);
            onNew();
          }}
          className={cn(ROW, "font-medium text-foreground")}
        >
          <SquarePen className="size-4 shrink-0" aria-hidden />
          {newLabel}
        </a>
        {links}
        <ExploreMenu />
      </div>

      <div className="mt-2 min-h-0 flex-1 overflow-y-auto px-2 pb-3">{children}</div>

      <Footer />
    </nav>
  );
}

const ROW =
  "flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 lg:h-8";

export function NavRow({
  icon: Icon,
  children,
  onClick,
  on,
}: {
  icon: LucideIcon;
  children: React.ReactNode;
  onClick: () => void;
  on?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} aria-current={on ? "page" : undefined} className={cn(ROW, on && "bg-surface-2 text-foreground")}>
      <Icon className="size-4 shrink-0" aria-hidden />
      {children}
    </button>
  );
}

/** A row that opens a menu beside it. */
export function NavMenu({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: React.ReactNode }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={cn(ROW, "data-[state=open]:bg-surface-2")}>
          <Icon className="size-4 shrink-0" aria-hidden />
          {label}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" className="max-h-[80vh] w-60 overflow-y-auto">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ExploreMenu() {
  return (
    <NavMenu icon={Compass} label="More from Atlas">
      {MODULE_GROUPS.map((g, i) => {
          const items = modulesByGroup(g).filter((m) => m.id !== "chat" && m.id !== "code" && m.status === "live");
          if (!items.length) return null;
          return (
            <React.Fragment key={g}>
              {i > 0 && <DropdownMenuSeparator />}
              <DropdownMenuLabel>{g}</DropdownMenuLabel>
              {items.map((m) => (
                <DropdownMenuItem key={m.id} asChild>
                  <AppLink href={m.href}>
                    <m.icon />
                    {m.label}
                  </AppLink>
                </DropdownMenuItem>
              ))}
            </React.Fragment>
          );
        })}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/docs">
            <LifeBuoy />
            Docs and help
          </Link>
        </DropdownMenuItem>
    </NavMenu>
  );
}

function Footer() {
  const { resolvedTheme, setTheme } = useTheme();
  // The server cannot know the theme, so its label must not claim to.
  const mounted = useMounted();
  const openKeys = useKeysStore((s) => s.setKeyModalOpen);
  const keys = useKeysStore((s) => s.keysPresent.length);
  return (
    <div className="shrink-0 space-y-2 border-t border-border p-2.5">
      {pricingPageEnabled() && <TestPlanSwitcher inline />}
      <div className="flex items-center gap-1">
        <AccountMenu quiet />
        <QuotaMeter className="ml-1 min-w-0 whitespace-nowrap border-0 bg-transparent px-1.5" />
        <span className="flex-1" />
        <IconButton label={keys ? "Your API keys" : "Connect an API key"} side="top" onClick={() => openKeys(true)}>
          <KeyRound />
        </IconButton>
        <IconButton
          label={!mounted ? "Change theme" : resolvedTheme === "dark" ? "Light theme" : "Dark theme"}
          side="top"
          onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}
        >
          {/* Both drawn, one shown: the theme is not known until the page is. */}
          <Sun className="hidden dark:block" />
          <Moon className="dark:hidden" />
        </IconButton>
      </div>
    </div>
  );
}
