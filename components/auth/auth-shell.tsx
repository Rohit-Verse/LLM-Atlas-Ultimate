import { BrandLockup } from "@/components/brand/logo";
import { Cover } from "@/components/charts/cover";
import { AppLink } from "@/components/nav/app-link";
import { Content } from "@/components/page/root";

/** What an account is for. Everything else works without one. */
const GAINS = ["Your chats and projects on every device", "Your plan, and what you have used of it", "Your keys stay in this browser, as before"];

/** Sign-in and register: the form, and beside it on a wide screen what it brings. */
export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-[100svh] w-full bg-background">
      <div className="flex min-w-0 flex-1 flex-col px-5 sm:px-8">
        <header className="flex h-16 items-center">
          <AppLink href="/" aria-label="LLM Atlas home" className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
            <BrandLockup size={26} />
          </AppLink>
        </header>
        <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center pb-24">
          <Content>{children}</Content>
        </main>
      </div>
      <aside aria-label="What an account is for" className="relative m-3 hidden flex-1 overflow-hidden rounded-2xl bg-surface-2 lg:block">
        <Cover name="sign in" width={800} height={900} className="absolute inset-0 !h-full" />
        <ul className="absolute inset-x-8 bottom-8 max-w-sm space-y-2 rounded-xl bg-surface p-5 text-body">
          {GAINS.map((g) => (
            <li key={g}>{g}</li>
          ))}
        </ul>
      </aside>
    </div>
  );
}
