"use client";

import * as React from "react";
import { AppLink as Link } from "@/components/nav/app-link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ProviderButtons, hasProviders } from "@/components/auth/provider-buttons";
import { OtpInput } from "@/components/auth/otp-input";
import { OTP_LENGTH } from "@/lib/auth/otp";
import { sendEmailCode, verifyEmailCode } from "@/lib/auth/actions";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import { safeNext } from "@/lib/auth/routes";
import { announce } from "@/lib/atlas-events";

export type AuthMode = "login" | "register";

/**
 * Matches Supabase's default one-email-per-minute limit. Offering a resend the
 * platform will refuse is worse than showing a countdown: one is a wait, the
 * other is a wait plus an error.
 */
const RESEND_SECONDS = 60;

const COPY = {
  login: { title: "Sign in", submit: "Continue with email", swapPrompt: "New here?", swapAction: "Create an account", swapHref: "/register" },
  register: { title: "Create an account", submit: "Continue with email", swapPrompt: "Have an account?", swapAction: "Sign in", swapHref: "/login" },
} as const;

type Step = "entry" | "code" | "done";

/**
 * Reasons `app/auth/callback/route.ts` can hand back, in the user's terms.
 *
 * A closed vocabulary on purpose: the callback never forwards provider error
 * text, so this is the whole set. Anything unrecognized gets the generic line
 * rather than being rendered raw.
 */
const CALLBACK_ERRORS: Record<string, string> = {
  access_denied: "You cancelled the sign-in. Try again below.",
  provider: "The sign-in was turned down there. Try another way.",
  expired: "That link has been used or has expired. Send a new one.",
  missing_code: "That link was not complete. Send a new one.",
  exchange: "We couldn't finish that sign-in. Try again.",
  not_configured: "This Atlas has no accounts.",
};

export function AuthForm({ mode }: { mode: AuthMode }) {
  const copy = COPY[mode];
  const router = useRouter();
  const params = useSearchParams();

  const next = safeNext(params.get("next"));
  const configured = isSupabaseConfigured();
  const providersOn = React.useMemo(() => hasProviders(), []);

  const [step, setStep] = React.useState<Step>("entry");
  const [email, setEmail] = React.useState("");
  const [code, setCode] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [cooldown, setCooldown] = React.useState(0);

  // A failed round trip through the callback comes back as `?error=`. It is
  // shown as a banner rather than as the field error, because it is about the
  // attempt that just failed, not about what is currently typed.
  const reason = params.get("error");
  const [dismissed, setDismissed] = React.useState(false);
  const callbackError =
    reason && !dismissed
      ? (CALLBACK_ERRORS[reason] ?? "That sign-in didn't complete. Try again.")
      : null;

  React.useEffect(() => {
    if (callbackError) announce(callbackError);
  }, [callbackError]);

  // Countdown for the resend affordance. Ticks only while it has to.
  React.useEffect(() => {
    if (cooldown <= 0) return;
    const t = window.setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => window.clearTimeout(t);
  }, [cooldown]);

  async function requestCode(e?: React.FormEvent) {
    e?.preventDefault();
    if (busy || !email.trim()) return;
    setBusy(true);
    setError(null);
    const { error: err } = await sendEmailCode(email, {
      create: mode === "register",
      next,
    });
    setBusy(false);
    if (err) {
      setError(err);
      return;
    }
    setCode("");
    setCooldown(RESEND_SECONDS);
    setStep("code");
    announce(`Sign-in email sent to ${email}. Open the link in it.`);
  }

  async function submitCode(value: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const { error: err } = await verifyEmailCode(email, value);
    setBusy(false);
    if (err) {
      setError(err);
      setCode("");
      announce(err);
      return;
    }
    setStep("done");
    announce("You are signed in.");
    router.replace(next);
  }

  if (!configured) {
    return (
      <>
        <Title note="This Atlas has no accounts. Everything works without one: your chats and projects are kept in this browser.">No sign-in needed</Title>
        <Button asChild variant="primary" size="lg" className="mt-6 w-full">
          <Link href="/chat">Open Atlas</Link>
        </Button>
      </>
    );
  }

  if (step === "done") return <Title note="Opening Atlas.">You are signed in</Title>;

  if (step === "code") {
    return (
      <div className="space-y-5">
        <Title note={<>An email is on its way to <span className="text-foreground">{email}</span>. Open the link in it. If it also has a six-digit code, you can enter that here.</>}>Look in your inbox</Title>
        <OtpInput
          id="auth-code"
          value={code}
          onChange={(v) => {
            setCode(v);
            if (error) setError(null);
          }}
          onComplete={submitCode}
          disabled={busy}
          invalid={Boolean(error)}
          describedBy={error ? "auth-error" : undefined}
        />
        {error && <ErrorLine>{error}</ErrorLine>}
        <Button type="button" variant="primary" size="lg" disabled={busy || code.length < OTP_LENGTH} onClick={() => submitCode(code)} className="w-full">
          {busy && <Loader2 className="size-4 animate-spin" />} Sign in
        </Button>
        <div className="flex items-center justify-between gap-3">
          <Button
            type="button"
            variant="ghost"
            className="-ml-3"
            onClick={() => {
              setStep("entry");
              setError(null);
              setCode("");
            }}
          >
            <ArrowLeft className="size-4" /> Another address
          </Button>
          <Button type="button" variant="ghost" className="-mr-3 tnum" disabled={cooldown > 0 || busy} onClick={() => void requestCode()}>
            {cooldown > 0 ? `New email in ${cooldown} s` : "Send it again"}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <Title note="No password to remember. Use an account you have, or get a link by email.">{copy.title}</Title>
      {callbackError && (
        <div role="alert" className="flex items-start gap-2 rounded-xl bg-danger/10 p-3 text-sm text-foreground">
          <span className="flex-1">{callbackError}</span>
          <button type="button" onClick={() => setDismissed(true)} aria-label="Close" className="-m-1 rounded-md p-1 text-muted-foreground hover:text-foreground">
            <X className="size-4" />
          </button>
        </div>
      )}
      <ProviderButtons next={next} onError={setError} />
      {providersOn && (
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="h-px flex-1 bg-border" />
          or
          <span className="h-px flex-1 bg-border" />
        </div>
      )}
      <form onSubmit={requestCode} className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="auth-email">Email address</Label>
          <Input
            id="auth-email"
            type="email"
            required
            autoFocus
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "auth-error" : undefined}
          />
        </div>
        {error && <ErrorLine>{error}</ErrorLine>}
        <Button type="submit" variant="primary" size="lg" disabled={busy} className="w-full">
          {busy && <Loader2 className="size-4 animate-spin" />} {copy.submit}
        </Button>
      </form>
      <p className="text-sm text-muted-foreground">
        {copy.swapPrompt}{" "}
        <Link href={{ pathname: copy.swapHref, query: { next } }} className="font-medium text-foreground underline underline-offset-4">
          {copy.swapAction}
        </Link>
      </p>
    </div>
  );
}

function Title({ children, note }: { children: React.ReactNode; note: React.ReactNode }) {
  return (
    <div>
      <h1 className="text-balance font-display text-headline">{children}</h1>
      <p className="mt-2 text-body text-soft">{note}</p>
    </div>
  );
}

function ErrorLine({ children }: { children: React.ReactNode }) {
  return (
    <p id="auth-error" role="alert" className="text-sm text-danger">
      {children}
    </p>
  );
}
