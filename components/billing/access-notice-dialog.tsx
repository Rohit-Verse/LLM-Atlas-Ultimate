"use client";

import { AppLink as Link } from "@/components/nav/app-link";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { signInUrlFor } from "@/lib/auth/routes";
import { useAccessNotice, type AccessNotice } from "@/lib/billing/access-notice";
import { getPlan, pricingPageEnabled } from "@/lib/billing/plans";
import { useKeysStore } from "@/lib/store/keys-store";

/** What to say, and the one thing to do about it besides using your own key. */
function content(n: AccessNotice, pathname: string) {
  if (n.kind === "auth_required") {
    return {
      title: "Sign in to keep going",
      text: `${n.message || "This Atlas needs an account to run models."} Your own API key works without an account.`,
      action: { label: "Sign in", href: signInUrlFor(pathname) },
    };
  }
  const upgrade = n.upgradePlan && pricingPageEnabled() ? getPlan(n.upgradePlan) : undefined;
  return {
    title: n.limit === "burst" ? "Short-term limit reached" : `${getPlan(n.plan)?.name ?? "Plan"} allowance used up`,
    text: n.message,
    action: upgrade && { label: `See ${upgrade.name}`, href: "/pricing" },
  };
}

/** The one dialog for "your allowance is spent" and "sign in to keep going". */
export function AccessNoticeDialog() {
  const { notice, clear } = useAccessNotice();
  const openKeys = useKeysStore((s) => s.setKeyModalOpen);
  const pathname = usePathname() ?? "/";
  if (!notice) return null;
  const { title, text, action } = content(notice, pathname);

  return (
    <Dialog open onOpenChange={(open) => !open && clear()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{text}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant={action ? "ghost" : "primary"}
            onClick={() => {
              clear();
              openKeys(true);
            }}
          >
            Use my own key
          </Button>
          {action && (
            <Button variant="primary" asChild>
              <Link href={action.href} onClick={clear}>
                {action.label}
              </Link>
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
