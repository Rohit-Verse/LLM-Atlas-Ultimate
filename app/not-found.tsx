import type { Metadata } from "next";
import { Cover } from "@/components/charts/cover";
import { AppLink } from "@/components/nav/app-link";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main className="mx-auto w-full max-w-[47.5rem] flex-1 self-start overflow-y-auto px-5 pb-16 pt-[12vh]">
      <Cover name="off the map" width={760} height={190} className="rounded-xl" />
      <h1 className="mt-7 font-display text-headline text-balance">This page is not on the map</h1>
      <p className="mt-2 text-body text-soft">The address may be old, or the page has moved.</p>
      <div className="mt-5 flex flex-wrap gap-2">
        <Button asChild variant="primary">
          <AppLink href="/chat">Go to Chat</AppLink>
        </Button>
        <Button asChild>
          <AppLink href="/">Home page</AppLink>
        </Button>
      </div>
    </main>
  );
}
