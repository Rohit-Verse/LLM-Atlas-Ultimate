"use client";

/**
 * Connecting Atlas to the person's computer: a line to run, and nothing else.
 * The link it prints finishes the rest, in whichever tab it is opened.
 */

import * as React from "react";
import { Check, Copy } from "lucide-react";
import { Choice, Problem, TextRow } from "@/components/settings/parts";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { credsFromPaste, helperCommand, whenPaired, type HelperMay } from "@/lib/computer/pairing";
import type { RunnerCreds } from "@/lib/computer/runner";

const MAY: { value: HelperMay; label: string; note: string }[] = [
  { value: "all", label: "Everything", note: "Files, commands, your servers and a Chrome window. It asks as the task says, and always before a push." },
  { value: "files", label: "Files only", note: "It reads and changes files in the folder, and runs nothing." },
  { value: "look", label: "Only look", note: "It reads files in the folder, and changes nothing." },
];

export function ConnectComputer({ folder: known, onCreds }: { /** The folder it has to be, when that is settled. */ folder?: string; onCreds: (creds: RunnerCreds) => Promise<void> }) {
  const [folder, setFolder] = React.useState(known ?? "");
  const [may, setMay] = React.useState<HelperMay>("all");
  const [pasted, setPasted] = React.useState("");
  const [copied, setCopied] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const [atlas, setAtlas] = React.useState("");
  React.useEffect(() => setAtlas(window.location.origin), []);

  const connect = async (creds: RunnerCreds | null) => {
    if (!creds) return setError("That is not the link the helper prints. Copy the whole line that starts with http.");
    setBusy(true);
    setError("");
    try {
      await onCreds(creds);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const latest = React.useRef(connect);
  latest.current = connect;
  React.useEffect(() => whenPaired((creds) => void latest.current(creds)), []);

  // Without a folder it would be the one of Atlas itself.
  const command = folder.trim() ? helperCommand({ folder, may, atlas }) : "";
  return (
    <div>
      {!known && <TextRow label="Your folder" value={folder} onChange={setFolder} placeholder="C:\projects\my-app" />}
      <div className="space-y-2 py-3">
        <p className="text-sm">What Atlas may do there</p>
        <Choice label="What Atlas may do there" value={may} options={MAY} onChange={setMay} />
        <p className="text-xs text-muted-foreground">{MAY.find((m) => m.value === may)!.note}</p>
      </div>
      <div className="space-y-2 py-3">
        <p className="text-sm">Run this in a terminal, in the folder of Atlas</p>
        <div className="flex items-start gap-1 rounded-lg border border-border bg-code py-1.5 pl-3 pr-1.5">
          <code className="min-w-0 flex-1 break-all py-1.5 text-xs">{command || <span className="text-muted-foreground">Write your folder above first</span>}</code>
          <IconButton
            label={copied ? "Copied" : "Copy"}
            disabled={!command}
            onClick={() =>
              void navigator.clipboard?.writeText(command).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1_500);
              })
            }
          >
            {copied ? <Check /> : <Copy />}
          </IconButton>
        </div>
        {command && <p className="text-xs text-muted-foreground">Then open the link it prints. This page goes on by itself.</p>}
      </div>
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void connect(credsFromPaste(pasted));
        }}
      >
        <div className="min-w-0 flex-1">
          <TextRow label="Or paste the link here" value={pasted} onChange={setPasted} secret />
        </div>
        <Button type="submit" className="mb-3" disabled={!pasted.trim() || busy}>
          {busy ? "Connecting" : "Connect"}
        </Button>
      </form>
      {error && <Problem>{error}</Problem>}
    </div>
  );
}
