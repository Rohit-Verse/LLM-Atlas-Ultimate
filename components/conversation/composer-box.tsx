"use client";

import * as React from "react";
import { ArrowUp, AudioLines, Loader2, Mic, Square, X } from "lucide-react";
import { IconButton } from "@/components/ui/icon-button";
import { LanguageSelect } from "@/components/voice/language-select";
import { useDictation } from "@/lib/hooks/use-speech";
import { useTypedEarly } from "@/lib/hooks/use-typed-early";
import { cn } from "@/lib/utils";

/** One thing the box can finish for the person: a command, a file name. */
export interface Completion {
  id: string;
  label: string;
  hint?: string;
  icon?: React.ReactNode;
  /** Text to put in place of what was typed so far. */
  insert?: string;
  /** Or something to do instead. The typed part is removed. */
  run?: () => void;
}

export interface ComposerBoxProps {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  /** Something is running. Send then queues, and Stop shows. */
  running?: boolean;
  onStop?: () => void;
  /** There is something to send besides text (a file, a note). */
  hasExtras?: boolean;
  /** Why it cannot be sent just yet, though it can be typed: a file is still being read. */
  hold?: string;
  disabled?: boolean;
  placeholder: string;
  label?: string;
  /** Said inside the box, above the text: a mode with consequences. */
  notice?: React.ReactNode;
  /** Files and notes that go with the message. */
  chips?: React.ReactNode;
  /** Bottom row, left: the "+" menu and whatever is switched on. */
  left?: React.ReactNode;
  /** Bottom row, right: the model. */
  right?: React.ReactNode;
  /** What to offer for the text before the caret, and where that text starts. */
  complete?: (text: string, caret: number) => { from: number; items: Completion[] } | null;
  onFiles?: (files: File[]) => void;
  /** ↑ in an empty box. */
  onEditLast?: () => void;
  /** Esc, when there is something to leave (editing). Returns whether it did. */
  onEscape?: () => boolean;
  onVoice?: () => void;
  /** Put the caret here again when this changes. */
  focusKey?: string | number;
  tone?: "default" | "private";
}

/**
 * The message box, the same in Chat and in Code.
 *
 * Text on top and one row under it: what can be added on the left, who answers
 * and send on the right. Everything optional sits behind the "+", and comes
 * back as a chip only while it is switched on.
 */
export function ComposerBox(p: ComposerBoxProps) {
  const ref = React.useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = React.useState(0);
  const [active, setActive] = React.useState(0);
  const [dismissed, setDismissed] = React.useState<string | null>(null);
  const { value, onChange } = p;

  const label = p.label ?? "Message";
  useTypedEarly(() => document.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${CSS.escape(label)}"]`), value, onChange);

  const valueRef = React.useRef(value);
  valueRef.current = value;
  const dictation = useDictation((said) => {
    const v = valueRef.current;
    onChange(v ? `${v.replace(/\s$/, "")} ${said.trim()}` : said.trim());
  }, () => valueRef.current);
  const shown = value + (dictation.listening && dictation.interim ? ` ${dictation.interim}` : "");

  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [shown]);
  React.useEffect(() => {
    if (p.focusKey === undefined) return;
    const el = ref.current;
    // A phone would open its keyboard over the page it was asked to show.
    if (!el || window.matchMedia("(pointer: coarse)").matches) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [p.focusKey]);

  const { complete } = p;
  const offer = React.useMemo(() => complete?.(value, Math.min(caret, value.length)) ?? null, [complete, value, caret]);
  const typed = offer ? value.slice(offer.from, caret) : "";
  const menu = offer && offer.items.length > 0 && dismissed !== typed ? offer : null;
  const at = menu ? Math.min(active, menu.items.length - 1) : 0;
  React.useEffect(() => setActive(0), [typed]);

  const pick = (item: Completion) => {
    if (!menu) return;
    const before = value.slice(0, menu.from);
    const after = value.slice(caret);
    if (item.run) {
      onChange(`${before}${after}`.trim());
      item.run();
      return;
    }
    const text = `${item.insert ?? item.label} `;
    onChange(before + text + after.replace(/^ /, ""));
    // A saved prompt has blanks: the first one is selected, so that typing fills it.
    const blank = /\{\{\s*\w+\s*\}\}/.exec(text);
    const pos = before.length + (blank ? blank.index : text.length);
    const end = blank ? pos + blank[0].length : pos;
    setCaret(end);
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(pos, end);
    });
  };

  const canSend = !p.disabled && !p.hold && (!!value.trim() || !!p.hasExtras);
  const send = () => {
    if (!canSend) return;
    if (dictation.listening) dictation.toggle();
    p.onSend();
  };
  const listId = React.useId();

  return (
    <div className="relative">
      {menu && (
        <ul
          id={listId}
          role="listbox"
          aria-label="Suggestions"
          className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-72 overflow-y-auto rounded-xl border border-border bg-popover p-1 text-left shadow-float"
        >
          {menu.items.map((item, i) => (
            <li
              key={item.id}
              role="option"
              aria-selected={i === at}
              id={`${listId}-${i}`}
              // The box keeps the focus, or the caret this is measured from goes.
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(item)}
              onMouseEnter={() => setActive(i)}
              className={cn("flex min-h-9 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm", i === at && "bg-surface-2")}
            >
              {item.icon && <span className="shrink-0 text-muted-foreground [&_svg]:size-4">{item.icon}</span>}
              <span className="shrink-0 text-foreground">{item.label}</span>
              {item.hint && <span className="min-w-0 truncate text-xs text-muted-foreground">{item.hint}</span>}
            </li>
          ))}
        </ul>
      )}
      <div
        className={cn(
          "rounded-2xl border bg-surface shadow-pop transition-colors focus-within:border-border-strong",
          p.tone === "private" ? "border-dashed border-border-strong" : "border-border",
        )}
        onClick={(e) => {
          // The whole box is the target, not only the line of text in it.
          if (e.target === e.currentTarget) ref.current?.focus();
        }}
      >
        {p.notice}
        {p.chips && <div className="flex flex-wrap gap-1.5 px-3 pt-3">{p.chips}</div>}
        <textarea
          ref={ref}
          rows={1}
          dir="auto"
          value={shown}
          disabled={p.disabled}
          placeholder={p.placeholder}
          aria-label={label}
          aria-autocomplete={p.complete ? "list" : undefined}
          aria-controls={menu ? listId : undefined}
          aria-activedescendant={menu ? `${listId}-${at}` : undefined}
          className="block max-h-[220px] w-full resize-none bg-transparent px-[1.125rem] pb-1.5 pt-4 text-base text-foreground outline-none placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap placeholder:text-faint disabled:opacity-60"
          onChange={(e) => {
            onChange(e.target.value);
            setCaret(e.target.selectionStart ?? e.target.value.length);
            setDismissed(null);
          }}
          onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (menu) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const n = menu.items.length;
                setActive((at + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                pick(menu.items[at]);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setDismissed(typed);
                return;
              }
            }
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            } else if (e.key === "ArrowUp" && !value && p.onEditLast) {
              e.preventDefault();
              p.onEditLast();
            } else if (e.key === "Escape" && p.onEscape?.()) {
              e.preventDefault();
              e.stopPropagation();
            }
          }}
          onPaste={(e) => {
            const files = Array.from(e.clipboardData.files);
            if (!files.length || !p.onFiles) return;
            e.preventDefault();
            p.onFiles(files);
          }}
        />
        {dictation.listening && (
          <div className="flex items-center gap-2 px-[1.125rem] pb-2 text-sm text-muted-foreground">
            Listening in
            <LanguageSelect onPicked={dictation.restart} />
          </div>
        )}
        {/* What stands in it can go by its width: beside a pane it is as narrow as on a phone. */}
        <div className="flex items-center gap-1 px-2 pb-2 pt-1 [container-type:inline-size]">
          <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">{p.left}</div>
          <div className="flex shrink-0 items-center gap-1">
            {p.right}
            {dictation.supported && (
              <IconButton
                label={dictation.listening ? "Stop dictating" : "Dictate"}
                on={dictation.listening}
                onClick={dictation.toggle}
                side="top"
                className={cn("size-9", dictation.listening && "text-action")}
              >
                <Mic />
              </IconButton>
            )}
            {p.running && (
              <IconButton
                label="Stop"
                keys="Esc"
                side="top"
                onClick={p.onStop}
                className="size-9 rounded-full border border-border text-foreground"
              >
                <Square className="!size-3 fill-current" />
              </IconButton>
            )}
            {(!p.running || canSend) &&
              (p.onVoice && dictation.supported && !canSend && !p.hold && !p.running ? (
                <IconButton label="Talk with Atlas" side="top" onClick={p.onVoice} className="size-9 rounded-full bg-surface-3 text-foreground">
                  <AudioLines />
                </IconButton>
              ) : (
                <IconButton
                  label={p.hold ?? (p.running ? "Send when it is done" : "Send message")}
                  side="top"
                  onClick={send}
                  disabled={!canSend}
                  className="size-9 rounded-full bg-action text-action-foreground hover:bg-action/90 hover:text-action-foreground disabled:bg-surface-3 disabled:text-muted-foreground disabled:opacity-100"
                >
                  <ArrowUp className="!size-[18px]" />
                </IconButton>
              ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Something that goes with the message, removable. */
export function Chip({
  icon,
  children,
  title,
  onRemove,
  removeLabel,
  tone = "default",
  busy,
  onClick,
}: {
  icon?: React.ReactNode;
  children: React.ReactNode;
  title?: string;
  onRemove?: () => void;
  removeLabel?: string;
  tone?: "default" | "bad";
  busy?: boolean;
  onClick?: () => void;
}) {
  const Body = onClick ? "button" : "span";
  return (
    <span
      title={title}
      className={cn(
        "inline-flex h-8 max-w-[16rem] shrink-0 items-center rounded-lg bg-surface-2 text-xs text-foreground/85 [&_svg]:size-3.5",
        tone === "bad" && "bg-danger/10 text-danger",
      )}
    >
      <Body {...(onClick ? { type: "button" as const, onClick } : {})} className="flex min-w-0 items-center gap-1.5 py-1.5 pl-2.5 pr-1.5">
        {busy ? <Loader2 className="shrink-0 animate-spin" aria-hidden /> : icon && <span className="shrink-0 text-muted-foreground">{icon}</span>}
        <span className="truncate">{children}</span>
      </Body>
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          aria-label={removeLabel ?? "Remove"}
          className="mr-1 grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-surface-3 hover:text-foreground"
        >
          <X className="!size-3" aria-hidden />
        </button>
      )}
    </span>
  );
}

/** A line inside the box, over the text, for a mode someone must not be in by accident. */
export function BoxNotice({
  icon,
  children,
  actions = [],
}: {
  icon?: React.ReactNode;
  children: React.ReactNode;
  actions?: { label: string; onClick: () => void }[];
}) {
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-2 text-sm text-muted-foreground [&_svg]:size-4 [&_svg]:shrink-0">
      {icon}
      <span className="min-w-0 flex-1 basis-48">{children}</span>
      {actions.map((a) => (
        <button key={a.label} type="button" onClick={a.onClick} className="shrink-0 py-1 font-medium text-foreground underline-offset-4 hover:underline">
          {a.label}
        </button>
      ))}
    </div>
  );
}
