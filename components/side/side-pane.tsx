"use client";

import * as React from "react";
import { CornerUpLeft, RotateCcw } from "lucide-react";
import { ComposerBox } from "@/components/conversation/composer-box";
import { UserMessage } from "@/components/conversation/message";
import { Steps } from "@/components/conversation/steps";
import { Thread } from "@/components/conversation/thread";
import { Working } from "@/components/conversation/working";
import { Markdown } from "@/components/markdown";
import { Button } from "@/components/ui/button";
import { blocksOf } from "@/lib/conversation/steps";
import { askSide, forgetSide, sideOf, stopSide, useSideStore, type SideTurn, type SideWork } from "@/lib/side/side-chat";
import { ofSide, type PointedAt } from "@/lib/workbench/context";

/** A conversation beside the main one: it knows that one, and adds nothing to it. */
export function SidePane({ chat, ...rest }: { /** Null while the main conversation has not begun. */ chat: string | null; work: () => SideWork; onPoint: (what: PointedAt) => void }) {
  if (!chat) {
    return (
      <div className="grid h-full place-items-center px-8 text-center text-sm text-muted-foreground">
        <p className="max-w-xs">A side chat stands beside a conversation, and this one has not begun. Say something in it first.</p>
      </div>
    );
  }
  return <Side key={chat} chat={chat} {...rest} />;
}

function Side({ chat, work, onPoint }: { chat: string; work: () => SideWork; onPoint: (what: PointedAt) => void }) {
  const turns = useSideStore(sideOf(chat));
  const [text, setText] = React.useState("");
  const running = turns.at(-1)?.state === "running";
  const send = () => {
    if (!text.trim() || running) return;
    void askSide(chat, text, work());
    setText("");
  };
  return (
    <Thread
      turns={turns.length ? turns.map((t) => <Turn key={t.id} turn={t} onPoint={onPoint} />) : null}
      resetKey={chat}
      running={running}
      greeting={<p className="mx-auto max-w-xs text-sm text-muted-foreground">Ask something beside the work. Atlas knows what is being done here, and nothing you ask changes it.</p>}
      composer={
        <ComposerBox
          value={text}
          onChange={setText}
          onSend={send}
          running={running}
          onStop={() => stopSide(chat)}
          hold={running ? "One question at a time here." : undefined}
          placeholder="Ask on the side"
          label="Side chat message"
          left={
            turns.length > 0 && (
              <Button size="sm" variant="ghost" onClick={() => forgetSide(chat)}>
                <RotateCcw /> Start over
              </Button>
            )
          }
        />
      }
    />
  );
}

function Turn({ turn: t, onPoint }: { turn: SideTurn; onPoint: (what: PointedAt) => void }) {
  const live = t.state === "running";
  const blocks = blocksOf(t.parts);
  return (
    <div className="pb-6">
      <UserMessage text={t.question} />
      {blocks.map((b, i) =>
        b.kind === "steps" ? (
          <Steps key={i} steps={b.steps} live={live && i === blocks.length - 1} />
        ) : (
          <div key={i} className="prose-atlas my-2 text-sm">
            <Markdown streaming={live && i === blocks.length - 1}>{b.text}</Markdown>
          </div>
        ),
      )}
      {live && <Working startedAt={t.startedAt} waiting={t.note ? { text: t.note } : null} label={blocks.length ? undefined : "Thinking"} />}
      {t.state === "stopped" && <p className="text-sm text-muted-foreground">Stopped.</p>}
      {t.error && (
        <p role="alert" className="text-sm text-danger">
          {t.error}
        </p>
      )}
      {!live && t.answer && (
        <Button size="sm" variant="secondary" className="mt-1" onClick={() => onPoint(ofSide(t.id, t.question, t.answer))}>
          <CornerUpLeft /> Send to main conversation
        </Button>
      )}
    </div>
  );
}
