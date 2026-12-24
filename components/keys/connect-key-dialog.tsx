"use client";

/**
 * Add a key of one's own, from wherever one is missing.
 *
 * Mounted once and opened from the keys store, for the provider that would
 * unblock what was asked for. The key is tried out before it is kept.
 */
import * as React from "react";
import { Check, ExternalLink, Eye, EyeOff, KeyRound, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { PROVIDERS } from "@/lib/catalog";
import { tierSummary } from "@/lib/catalog/free-tier-copy";
import { tryKey, type KeyAnswer } from "@/lib/keys/try-key";
import { useKeysStore } from "@/lib/store/keys-store";

export function ConnectKeyDialog() {
  const open = useKeysStore((s) => s.keyModalOpen);
  const setOpen = useKeysStore((s) => s.setKeyModalOpen);
  const provider = useKeysStore((s) => s.keyModalProvider);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-md">
        <KeyForm key={provider} />
      </DialogContent>
    </Dialog>
  );
}

const hostOf = (url: string) => new URL(url).host.replace(/^www\./, "");

function KeyForm() {
  const setOpen = useKeysStore((s) => s.setKeyModalOpen);
  const provider = useKeysStore((s) => s.keyModalProvider);
  const saved = useKeysStore((s) => s.providerKeys[provider] ?? "");
  const setProviderKey = useKeysStore((s) => s.setProviderKey);
  const clearProviderKey = useKeysStore((s) => s.clearProviderKey);
  const meta = PROVIDERS[provider];
  const from = meta.consoleUrl ?? meta.freeTier?.signupUrl ?? meta.docsUrl;

  const [draft, setDraft] = React.useState(saved);
  const [shown, setShown] = React.useState(false);
  const [checking, setChecking] = React.useState(false);
  const [answer, setAnswer] = React.useState<KeyAnswer | null>(null);
  const key = draft.trim();
  const kept = !!saved && key === saved;
  const id = React.useId();

  /** Closed while it was being checked: then it is nobody's wish any more. */
  const here = React.useRef(true);
  React.useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);

  function keep() {
    setProviderKey(provider, key);
    toast(`${meta.name} is connected`, { tone: "success" });
    setOpen(false);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!key || checking || kept) return;
    setAnswer(null);
    setChecking(true);
    const said = await tryKey(provider, key);
    if (!here.current) return;
    setChecking(false);
    if (said.ok) keep();
    else setAnswer(said);
  }

  return (
    <form onSubmit={save} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{saved ? `Your ${meta.name} key` : `Add your ${meta.name} key`}</DialogTitle>
        <DialogDescription>{tierSummary(meta)}</DialogDescription>
      </DialogHeader>

      <div>
        <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
          <label htmlFor={id} className="font-medium">
            Key
          </label>
          <a href={from} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-action hover:underline">
            Get one at {hostOf(from)} <ExternalLink className="size-3.5" aria-hidden />
          </a>
        </div>
        <div className="relative">
          <Input
            id={id}
            type={shown ? "text" : "password"}
            autoComplete="off"
            spellCheck={false}
            placeholder={meta.keyPrefix ? `${meta.keyPrefix}…` : "Paste it here"}
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setAnswer(null);
            }}
            aria-invalid={!!answer && !answer.unknown}
            aria-describedby={`${id}-said`}
            className="h-10 pr-10 font-mono"
          />
          <IconButton label={shown ? "Hide the key" : "Show the key"} onClick={() => setShown((v) => !v)} className="absolute right-1 top-1/2 -translate-y-1/2">
            {shown ? <EyeOff /> : <Eye />}
          </IconButton>
        </div>
        <p id={`${id}-said`} role="status" className="mt-1.5 min-h-5 text-sm text-muted-foreground">
          {checking ? (
            `Asking ${meta.name} whether it works …`
          ) : answer ? (
            <span className={answer.unknown ? "text-warning" : "text-danger"}>{answer.error}</span>
          ) : kept ? (
            <span className="inline-flex items-center gap-1.5">
              <Check className="size-4 text-success" aria-hidden /> In use
            </span>
          ) : (
            "It stays in this browser, encrypted. Atlas passes it on with each request and does not keep it."
          )}
        </p>
      </div>

      <DialogFooter>
        {saved && (
          <Button
            type="button"
            variant="ghost"
            className="sm:mr-auto"
            onClick={() => {
              clearProviderKey(provider);
              setDraft("");
              setAnswer(null);
            }}
          >
            Remove it
          </Button>
        )}
        {answer?.unknown && (
          <Button type="button" variant="secondary" onClick={keep}>
            Save it anyway
          </Button>
        )}
        <Button type="submit" variant="primary" disabled={!key || checking || kept}>
          {checking && <Loader2 className="animate-spin" aria-hidden />}
          {answer?.unknown ? "Check again" : "Check and save"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Small badge/button that opens the dialog and reflects connection state. */
export function ConnectKeyButton({ className }: { className?: string }) {
  const setOpen = useKeysStore((s) => s.setKeyModalOpen);
  // `keysPresent`, not the key itself: that is decrypted async, and
  // this badge only needs to know whether one exists.
  const connected = useKeysStore((s) => s.keysPresent.length > 0);
  return (
    <button
      onClick={() => setOpen(true)}
      className={className}
      title={connected ? "OpenRouter key connected" : "Connect your OpenRouter key for paid models"}
    >
      <KeyRound className="size-4" />
      <Badge
        variant={connected ? "success" : "outline"}
        className="hidden whitespace-nowrap xl:inline-flex"
      >
        {connected ? "BYOK on" : "Connect key"}
      </Badge>
    </button>
  );
}
