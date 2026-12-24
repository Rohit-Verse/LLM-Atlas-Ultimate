"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CHECKS, type Check, type CheckType, type Test } from "@/lib/bench/tests";

/** A question of one's own, or a change to one that is there. */
export function TestDialog({ test, onClose, onSave, onRemove }: { test: Test | "new" | null; onClose: () => void; onSave: (t: Test) => void; onRemove: (id: string) => void }) {
  return (
    <Dialog open={!!test} onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{test === "new" ? "New question" : "Change the question"}</DialogTitle>
          <DialogDescription>Every model gets it word for word. The best questions come from your own work.</DialogDescription>
        </DialogHeader>
        {test && <Form key={test === "new" ? "new" : test.id} test={test === "new" ? null : test} onSave={onSave} onRemove={onRemove} />}
      </DialogContent>
    </Dialog>
  );
}

function Form({ test, onSave, onRemove }: { test: Test | null; onSave: (t: Test) => void; onRemove: (id: string) => void }) {
  const [question, setQuestion] = React.useState(test?.question ?? "");
  const [title, setTitle] = React.useState(test?.title ?? "");
  const [type, setType] = React.useState<CheckType>(test?.check.type ?? "contains");
  const [value, setValue] = React.useState(test && "value" in test.check ? String(test.check.value) : "");
  const kind = CHECKS.find((c) => c.type === type)!;

  let wrong = "";
  if (kind.value && !value.trim()) wrong = " ";
  else if (type === "words" && !(Number(value) >= 1)) wrong = "Give a number of words.";
  else if (type === "regex") {
    try {
      new RegExp(value);
    } catch {
      wrong = "That pattern cannot be read.";
    }
  }
  const save = (e: React.FormEvent) => {
    e.preventDefault();
    if (!question.trim() || wrong) return;
    const check = (type === "words" ? { type, value: Math.round(Number(value)) } : kind.value ? { type, value: value.trim() } : { type }) as Check;
    onSave({ id: test?.id ?? `q${Date.now().toString(36)}`, title: title.trim() || question.trim().split("\n")[0].slice(0, 60), question, check });
  };
  return (
    <form onSubmit={save} className="grid gap-4">
      <label className="text-sm text-soft">
        Question
        <textarea
          autoFocus
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          rows={5}
          className="mt-1 w-full resize-y rounded-xl border border-border-strong bg-surface px-3.5 py-2.5 text-body text-foreground focus-visible:border-action focus-visible:outline-none"
        />
      </label>
      <div className="text-sm text-soft">
        <span id="bench-right">A right answer</span>
        <Select value={type} onValueChange={(v) => setType(v as CheckType)}>
          <SelectTrigger aria-labelledby="bench-right" className="mt-1 text-foreground">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CHECKS.map((c) => (
              <SelectItem key={c.type} value={c.type}>
                {c.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {kind.value && <Input value={value} onChange={(e) => setValue(e.target.value)} aria-label={kind.value} placeholder={kind.value} inputMode={type === "words" ? "numeric" : undefined} className="mt-2 text-foreground" />}
        {wrong.trim() && (
          <p role="alert" className="mt-1 text-danger">
            {wrong}
          </p>
        )}
      </div>
      <label className="text-sm text-soft">
        Short name, if you like
        <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} className="mt-1 text-foreground" />
      </label>
      <div className="flex items-center justify-between gap-2">
        {test ? (
          <Button type="button" variant="ghost" onClick={() => onRemove(test.id)}>
            Remove
          </Button>
        ) : (
          <span />
        )}
        <Button type="submit" variant="primary" disabled={!question.trim() || !!wrong}>
          {test ? "Save" : "Add"}
        </Button>
      </div>
    </form>
  );
}
