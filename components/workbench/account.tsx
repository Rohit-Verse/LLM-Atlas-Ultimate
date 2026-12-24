"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { useTheme } from "next-themes";
import { CircleHelp, CircleUser, Gauge, KeyRound, LogIn, LogOut, Moon, Shield, Sparkles, Sun } from "lucide-react";
import { AppLink } from "@/components/nav/app-link";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { signInUrlFor } from "@/lib/auth/routes";
import { pricingPageEnabled } from "@/lib/billing/plans";
import { signOut, useAuth } from "@/lib/hooks/use-auth";
import { useMounted } from "@/lib/hooks/use-media-query";
import { useEntitlements } from "@/lib/store/entitlements-store";
import { usePanels } from "@/lib/store/panels-store";

/** Who this is and on which plan, and what belongs to that. */
export function AccountRow({ className }: { className?: string }) {
  const { configured, email, profile, loading, isAdmin } = useAuth();
  const plan = useEntitlements();
  const sells = pricingPageEnabled();
  const openSettings = usePanels((s) => s.openSettings);
  const setAsk = usePanels((s) => s.setAsk);
  const { resolvedTheme, setTheme } = useTheme();
  // The server cannot know the theme, so its label must not claim to.
  const mounted = useMounted();
  const dark = mounted && resolvedTheme === "dark";
  const pathname = usePathname();
  const router = useRouter();

  const name = profile?.display_name?.trim() || email;
  const planName = sells ? `${plan.planId[0].toUpperCase()}${plan.planId.slice(1)} plan` : "Everything is free here";
  // Signed in says who; on this computer only, the plan is all there is to say.
  const label = name ?? (sells ? planName : "Your Atlas");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={className}>
        <CircleUser className="size-4 shrink-0" aria-hidden />
        <span className="truncate">{label}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-64">
        <DropdownMenuLabel>
          {name && <span className="block truncate text-sm font-medium text-foreground">{name}</span>}
          <span className="block font-normal">{planName}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {sells && (
          <DropdownMenuItem asChild>
            <AppLink href="/pricing">
              <Sparkles /> See plans
            </AppLink>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => openSettings("plan")}>
          <Gauge /> Usage
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => openSettings("keys")}>
          <KeyRound /> Models and keys
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setTheme(dark ? "light" : "dark")}>
          {dark ? <Sun /> : <Moon />} {!mounted ? "Change theme" : dark ? "Light theme" : "Dark theme"}
        </DropdownMenuItem>
        {!/^\/(chat|code)/.test(pathname) && (
          <DropdownMenuItem onSelect={() => setAsk(true)}>
            <CircleHelp /> Help
          </DropdownMenuItem>
        )}
        {isAdmin && (
          <DropdownMenuItem asChild>
            <AppLink href="/admin">
              <Shield /> Admin
            </AppLink>
          </DropdownMenuItem>
        )}
        {/* Without accounts on this deployment there is nothing to sign in to. */}
        {configured && !loading && (
          <>
            <DropdownMenuSeparator />
            {email ? (
              <DropdownMenuItem
                onSelect={() =>
                  // Somewhere public: a page that needs an account would send them straight to the sign-in.
                  void signOut().then(() => {
                    router.push("/");
                    router.refresh();
                  })
                }
              >
                <LogOut /> Sign out
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem asChild>
                <AppLink href={signInUrlFor(pathname)}>
                  <LogIn /> Sign in to keep your chats
                </AppLink>
              </DropdownMenuItem>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
