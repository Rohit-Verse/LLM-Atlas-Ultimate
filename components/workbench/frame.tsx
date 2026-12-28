"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { usePathname, useRouter } from "next/navigation";
import { Content } from "@/components/page/root";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { toast, Toaster } from "@/components/ui/toast";
import { Header } from "@/components/workbench/header";
import { Menu } from "@/components/workbench/menu";
import { useActivity } from "@/components/workbench/use-activity";
import { useGo } from "@/components/workbench/use-go";
import { useStage } from "@/lib/relief/stage";
import { useScrollMemory } from "@/lib/hooks/use-page-scroll";
import { moduleOf } from "@/lib/modules";
import { stayWhenOffline } from "@/lib/nav/offline";
import { warmPages } from "@/lib/nav/warm";
import { usePanels } from "@/lib/store/panels-store";
import { useUIStore } from "@/lib/store/ui-store";
import { cn } from "@/lib/utils";
import { onNotice } from "@/lib/workbench/activity";

const LeaveDialog = dynamic(() => import("@/components/code/leave-dialog").then((m) => m.LeaveDialog), { ssr: false });

// Comes with the first page that wants it, and stays: the camera flies between pages.
const Backdrop = dynamic(() => import("@/components/relief/backdrop"), { ssr: false });

const WORKPLACE = /^\/(chat|code)(\/|$)/;
/** Every page brings its own bar, but these are not rebuilt yet and get one here. */
const NO_BAR = /^\/(account|admin)(\/|$)/;

/**
 * The window every page is in: the menu, and the page.
 *
 * On a wide screen the menu sits beside the page and can be hidden; on a phone
 * it slides over it.
 */
export function Frame({ beside, children }: { /** Stands next to the page: Ask Atlas. */ beside?: React.ReactNode; children: React.ReactNode }) {
  const hidden = useUIStore((s) => s.navHidden);
  const open = useUIStore((s) => s.mobileNavOpen);
  const setOpen = useUIStore((s) => s.setMobileNavOpen);
  const asked = usePanels((s) => s.ask);
  const { view, works } = useStage();
  const [met, setMet] = React.useState(false);
  if (view && !met) setMet(true);
  // Seen from above the landscape is the page, and the pointer goes through to its peaks.
  const through = view === "models" && works === true;

  // Choosing something in the drawer is what it was opened for.
  const pathname = usePathname();
  React.useEffect(() => setOpen(false), [pathname, setOpen]);
  useMenuKey();
  useStayWhenOffline();
  useWarmPages();

  return (
    <div className="relative isolate flex h-dvh w-full overflow-hidden bg-background">
      {met && (
        <div className="absolute inset-0 -z-10">
          <Backdrop />
        </div>
      )}
      <aside data-keep className={cn("my-3 ml-3 hidden w-[16.5rem] shrink-0 overflow-hidden rounded-2xl bg-surface/90", !hidden && "lg:block", asked && !WORKPLACE.test(pathname) && "max-[1979px]:min-[1700px]:hidden")}>
        <Menu />
      </aside>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" hideClose className="w-[min(19rem,86vw)] gap-0 p-0 lg:hidden">
          <SheetTitle className="sr-only">Menu</SheetTitle>
          <SheetDescription className="sr-only">Conversations and the rest of Atlas</SheetDescription>
          <Menu />
        </SheetContent>
      </Sheet>
      <main className={cn("flex min-w-0 flex-1 flex-col", through && "pointer-events-none")}>
        <WithBar pathname={pathname} page={<Content>{children}</Content>} />
      </main>
      {beside}
      <Notices />
    </div>
  );
}

function WithBar({ pathname, page }: { pathname: string; page: React.ReactNode }) {
  const scroll = useScrollMemory(pathname);
  if (!NO_BAR.test(pathname)) return <>{page}</>;
  return (
    <>
      <Header title={moduleOf(pathname)?.label ?? ""} />
      <div ref={scroll} data-page-scroll className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        {page}
      </div>
    </>
  );
}

function useStayWhenOffline() {
  const router = useRouter();
  React.useEffect(
    () =>
      stayWhenOffline(
        () => toast("You are offline, so that page cannot open yet. What you have open here stays."),
        () => router.refresh(),
      ),
    [router],
  );
}

/** The next pages come while this one is being read. Once a visit is enough: they are kept. */
function useWarmPages() {
  const router = useRouter();
  const pathname = usePathname();
  const first = React.useRef(pathname);
  React.useEffect(() => warmPages((href) => router.prefetch(href), first.current), [router]);
}

/** Ctrl+B hides the menu and brings it back; on a phone it opens the drawer. */
function useMenuKey() {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "b" || e.defaultPrevented) return;
      e.preventDefault();
      const s = useUIStore.getState();
      if (window.innerWidth >= 1024) s.toggleNav();
      else s.setMobileNavOpen(!s.mobileNavOpen);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/** Short messages, among them those from work that goes on elsewhere. */
function Notices() {
  const { go } = useGo();
  const inCode = useActivity().some((a) => a.id.startsWith("code:"));
  // Kept once there was a task: it is asked as the task ends, too.
  const [met, setMet] = React.useState(false);
  if (inCode && !met) setMet(true);
  React.useEffect(
    () => onNotice((n) => toast(n.text, { tone: n.tone, durationMs: 10_000, action: { label: "Open", onClick: () => go(n.href) } })),
    [go],
  );
  return (
    <>
      <Toaster />
      {met && <LeaveDialog />}
    </>
  );
}
