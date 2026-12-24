"use client";

import * as React from "react";
import { Check, Copy } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { Segmented } from "@/components/ui/segmented";
import { cn } from "@/lib/utils";

export type SnippetLang = "typescript" | "python" | "curl";

/** The language one took last, for every snippet that follows. */
let last: SnippetLang = "typescript";

/** The same request in three languages, ready to copy. */
export function Snippet({ code, className }: { code: Record<SnippetLang, string>; className?: string }) {
  const [lang, setLang] = React.useState(last);
  const [copied, setCopied] = React.useState(false);
  const copy = () =>
    navigator.clipboard.writeText(code[lang]).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => {},
    );
  return (
    <div className={cn("min-w-0 overflow-hidden rounded-xl border border-border bg-surface", className)}>
      <div className="flex items-center justify-between gap-2 border-b border-border p-1.5">
        <Segmented
          label="Language"
          value={lang}
          onChange={(l) => {
            last = l;
            setLang(l);
          }}
          options={[
            { value: "typescript", label: "JavaScript" },
            { value: "python", label: "Python" },
            { value: "curl", label: "curl" },
          ]}
          className="bg-transparent"
        />
        <IconButton label={copied ? "Copied" : "Copy the code"} onClick={() => void copy()}>
          {copied ? <Check /> : <Copy />}
        </IconButton>
      </div>
      <pre tabIndex={0} className="max-h-[55vh] overflow-auto px-4 py-3.5 font-mono text-[0.8125rem] leading-relaxed focus-visible:outline-none">
        <code>{code[lang]}</code>
      </pre>
    </div>
  );
}
