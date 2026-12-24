"use client";

/** How Atlas answers in Chat. What changes for one message is behind the "+" of the message box instead. */

import * as React from "react";
import { Choice, Group, Row, SwitchRow, TextRow } from "@/components/settings/parts";
import { WebSearchSettings } from "@/components/settings/web-search";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { AgenticMode } from "@/lib/chat/agentic";
import { STYLE_PRESETS, useSettingsStore, type ReasoningEffort } from "@/lib/store/settings-store";
import { classify } from "@/lib/tools/spec";

const STYLES = STYLE_PRESETS.map((p) => ({ value: p.id, label: p.label }));
const THINKING: { value: ReasoningEffort; label: string }[] = [
  { value: "off", label: "As usual" },
  { value: "low", label: "A little" },
  { value: "medium", label: "More" },
  { value: "high", label: "As long as it takes" },
];
const BUILDING: { value: AgenticMode; label: string }[] = [
  { value: "auto", label: "When it fits" },
  { value: "off", label: "Only when I choose it" },
  { value: "always", label: "Every time" },
];
const FIXING = [
  { value: 0 as const, label: "Only tell me" },
  { value: 1 as const, label: "Try once" },
  { value: 3 as const, label: "Try three times" },
];
const CARRYING_ON = [
  { value: 0 as const, label: "Ask me" },
  { value: 1 as const, label: "Once" },
  { value: 2 as const, label: "Twice" },
];

export function SettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85dvh] max-w-xl flex-col gap-0 p-0">
        <DialogHeader className="shrink-0 border-b border-border px-6 py-4 pr-12">
          <DialogTitle>Chat settings</DialogTitle>
          <DialogDescription>Used in every chat. Kept in this browser.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-5 overflow-y-auto px-6 py-5">
          <ChatSettings />
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ChatSettings() {
  const s = useSettingsStore();
  const remembered = Object.entries(s.toolPolicy).filter(([, rule]) => rule !== "ask");
  return (
    <>
      <Group title="You">
        <TextRow label="What should Atlas call you?" value={s.displayName} onChange={(displayName) => s.set({ displayName })} placeholder="Your name" />
        <TextRow
          label="What should Atlas know about you?"
          value={s.aboutYou}
          onChange={(aboutYou) => s.set({ aboutYou })}
          placeholder="Your work, what you use, what you care about"
          lines={3}
        />
      </Group>

      <Group title="Answers">
        <TextRow
          label="How should Atlas answer?"
          value={s.responseGuidance}
          onChange={(responseGuidance) => s.set({ responseGuidance })}
          placeholder="Short and direct. Show the code first."
          lines={3}
        />
        <Row label="Style" note={STYLE_PRESETS.find((p) => p.id === s.style)?.hint} stacked>
          <Choice label="Style" value={s.style} options={STYLES} onChange={(style) => s.set({ style })} />
        </Row>
        <Row label="Thinking before it answers" note="Longer is slower, and better for hard questions. Only some models can." stacked>
          <Choice label="Thinking before it answers" value={s.reasoningEffort} options={THINKING} onChange={(reasoningEffort) => s.set({ reasoningEffort })} />
        </Row>
        <SwitchRow label="Read answers aloud" note="With your browser's own voice." on={s.voiceAutoRead} onChange={() => s.toggle("voiceAutoRead")} />
        <SwitchRow label="Keep every step open" note="Otherwise the work behind an answer is one line you can open." on={s.detailedActivity} onChange={() => s.toggle("detailedActivity")} />
      </Group>

      <Group title="What Atlas may use">
        <SwitchRow label="The web" note="To look things up when that helps." on={s.webSearch} onChange={() => s.toggle("webSearch")} />
        <SwitchRow label="Memory" note="What it has learned about you in earlier chats." on={s.memory} onChange={() => s.toggle("memory")} />
        <SwitchRow label="Skills" note="Instructions for particular kinds of work, read only when needed." on={s.skills} onChange={() => s.toggle("skills")} />
        <SwitchRow
          label="Python"
          note="To calculate, read data and make files. It runs in this browser, and about 10 MB is loaded the first time."
          on={s.codeExecution}
          onChange={() => s.toggle("codeExecution")}
        />
        <SwitchRow label="Models, prices and news from Atlas" note="So answers about models come from the live list." on={s.atlasTools} onChange={() => s.toggle("atlasTools")} />
      </Group>

      <WebSearchSettings />

      <Group title="Building apps">
        <Row label="Work on it in many steps" note="It keeps a checklist, and may take much longer than an answer." stacked>
          <Choice label="Work on it in many steps" value={s.agenticMode} options={BUILDING} onChange={(agenticMode) => s.set({ agenticMode })} />
        </Row>
        <SwitchRow label="Try it out before saying it is done" note="In this browser, out of sight. It costs nothing." on={s.autoVerifyArtifacts} onChange={() => s.toggle("autoVerifyArtifacts")} />
        {s.autoVerifyArtifacts && (
          <Row label="When something in it is broken" stacked>
            <Choice label="When something in it is broken" value={s.autoRepairAttempts} options={FIXING} onChange={(autoRepairAttempts) => s.set({ autoRepairAttempts })} />
          </Row>
        )}
        <Row label="Carry on when a long build reaches its number of steps" note="A limit on money or time always waits for you." stacked>
          <Choice label="Carry on by itself" value={s.autoContinueRounds} options={CARRYING_ON} onChange={(autoContinueRounds) => s.set({ autoContinueRounds })} />
        </Row>
      </Group>

      {remembered.length > 0 && (
        <Group title="What you decided for good">
          {remembered.map(([tool, rule]) => (
            <Row key={tool} label={classify(tool).title} note={rule === "always" ? "Allowed without asking" : "Never allowed"}>
              <Button variant="outline" size="sm" onClick={() => s.setToolRule(tool, "ask")}>
                Ask again
              </Button>
            </Row>
          ))}
        </Group>
      )}
    </>
  );
}
