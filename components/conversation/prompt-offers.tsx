"use client";

import * as React from "react";
import { BookText } from "lucide-react";
import type { Completion } from "@/components/conversation/composer-box";
import { latest, usePromptStore } from "@/lib/store/prompt-store";

/** Saved prompts, for the list that `/` opens in every message box. */
export function usePromptOffers(): Completion[] {
  const prompts = usePromptStore((s) => s.prompts);
  return React.useMemo(() => prompts.map((p) => ({ id: `prompt:${p.id}`, label: p.title, hint: latest(p).body.split("\n")[0], icon: <BookText />, insert: latest(p).body })), [prompts]);
}
