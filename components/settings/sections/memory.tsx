"use client";

/** What Atlas remembers from one chat to the next. All of it in one list, to read, correct and forget. */

import * as React from "react";
import { FileText, Trash2 } from "lucide-react";
import { Group, Lead, List, Row, SwitchRow, TextRow } from "@/components/settings/parts";
import { ConfirmDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Input } from "@/components/ui/input";
import { clearPastChatIndex, indexedConversationCount } from "@/lib/chat/chat-index";
import { categoryOf, MEMORY_CATEGORIES, type MemoryItem } from "@/lib/chat/memory";
import type { MemoryFile } from "@/lib/chat/memory-fs";
import { deleteMemoryFile, listMemoryFiles } from "@/lib/chat/memory-repo";
import { useMemoryStore } from "@/lib/store/memory-store";
import { useSettingsStore } from "@/lib/store/settings-store";
import { timeAgo } from "@/lib/utils";

export function MemorySection() {
  const m = useMemoryStore();
  const on = useSettingsStore((s) => s.memory);
  const toggle = useSettingsStore((s) => s.toggle);
  const [draft, setDraft] = React.useState("");
  const [files, setFiles] = React.useState<MemoryFile[]>([]);
  const [chats, setChats] = React.useState(0);
  const [clearing, setClearing] = React.useState(false);

  // These two are in the database, not in a store that says when it changes.
  const read = React.useCallback(() => {
    void listMemoryFiles().then(setFiles, () => setFiles([]));
    void indexedConversationCount().then(setChats, () => setChats(0));
  }, []);
  React.useEffect(read, [read]);

  const nothing = !m.items.length && !files.length;
  return (
    <>
      <SwitchRow label="Remember useful things" note="Atlas picks up what helps next time, and says so under the answer." on={on} onChange={() => toggle("memory")} />

      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          m.add(draft, "manual");
          setDraft("");
        }}
      >
        <Input value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Something to remember" placeholder="Something Atlas should remember" className="h-9 flex-1" />
        <Button type="submit" disabled={!draft.trim()}>
          Remember
        </Button>
      </form>

      {nothing && <Lead>Nothing is remembered yet. Tell Atlas “remember that I use metric units” in any chat, or write it here.</Lead>}

      {MEMORY_CATEGORIES.map((c) => {
        const items = m.items.filter((i) => categoryOf(i) === c.id);
        return (
          items.length > 0 && (
            <Group key={c.id} title={c.label}>
              <List>
                {items.map((i) => (
                  <Fact key={i.id} item={i} />
                ))}
              </List>
            </Group>
          )
        );
      })}

      {files.length > 0 && (
        <Group title="Notes Atlas wrote for itself">
          <List>
            {[...files]
              .sort((a, b) => a.path.localeCompare(b.path))
              .map((f) => (
                <li key={f.path} className="flex items-start gap-2 py-1.5">
                  <div className="min-w-0 flex-1">
                    <details className="group">
                      <summary className="flex cursor-pointer items-center gap-2 rounded-md py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
                        <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                        <span className="min-w-0 flex-1 truncate">{f.path}</span>
                        <span className="shrink-0 text-xs text-faint">{timeAgo(f.updatedAt)}</span>
                      </summary>
                      <p className="max-h-56 overflow-auto whitespace-pre-wrap py-2 text-sm text-soft">{f.text}</p>
                    </details>
                  </div>
                  <IconButton label={`Forget ${f.path}`} onClick={() => void deleteMemoryFile(f.path).then(read)}>
                    <Trash2 />
                  </IconButton>
                </li>
              ))}
          </List>
        </Group>
      )}

      <Group title="In short">
        <TextRow
          label="A few lines that go along with every chat"
          note="Write them yourself, or let Atlas make them from the list above. That replaces what is written here."
          value={m.summary}
          onChange={m.setSummary}
          placeholder="What Atlas should always keep in mind about you"
          lines={3}
        />
        {m.items.length > 0 && (
          <Button size="sm" onClick={m.regenerateSummary}>
            Write it from the list
          </Button>
        )}
      </Group>

      {(chats > 0 || !nothing || m.summary) && (
        <Group title="Forget">
          {chats > 0 && (
            <Row label="Looking things up in earlier chats" note={`${chats} ${chats === 1 ? "chat is" : "chats are"} ready to be searched. The chats themselves stay.`}>
              <Button size="sm" onClick={() => void clearPastChatIndex().then(read)}>
                Forget these
              </Button>
            </Row>
          )}
          {(m.items.length > 0 || m.summary) && (
            <Row label="Everything in the list, and the lines in short">
              <Button size="sm" variant="danger" onClick={() => setClearing(true)}>
                Forget all
              </Button>
            </Row>
          )}
        </Group>
      )}
      <ConfirmDialog
        open={clearing}
        onOpenChange={setClearing}
        title="Forget everything in the list?"
        description="What you and Atlas wrote down about you goes. Your chats stay. This cannot be undone."
        confirmLabel="Forget all"
        destructive
        onConfirm={() => {
          m.clear();
          setClearing(false);
        }}
      />
    </>
  );
}

/** One thing that is remembered. A click corrects it. */
function Fact({ item }: { item: MemoryItem }) {
  const update = useMemoryStore((s) => s.update);
  const remove = useMemoryStore((s) => s.remove);
  const setCategory = useMemoryStore((s) => s.setCategory);
  const [text, setText] = React.useState<string | null>(null);
  const done = () => {
    if (text?.trim() && text !== item.content) update(item.id, text);
    setText(null);
  };
  if (text !== null)
    return (
      <li className="flex items-center gap-2 py-2">
        <Input
          autoFocus
          value={text}
          aria-label="What to remember"
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") done();
            if (e.key === "Escape") {
              e.stopPropagation();
              setText(null);
            }
          }}
          className="h-9 flex-1"
        />
        <select
          value={categoryOf(item)}
          aria-label="Kind"
          onChange={(e) => setCategory(item.id, e.target.value as never)}
          className="h-9 rounded-md border border-border bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
        >
          {MEMORY_CATEGORIES.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
        <Button size="sm" onClick={done}>
          Save
        </Button>
      </li>
    );
  return (
    <li className="flex items-center gap-2">
      <button type="button" onClick={() => setText(item.content)} title="Change this" className="min-w-0 flex-1 rounded-md py-2.5 text-left text-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60">
        {item.content}
      </button>
      <span className="shrink-0 text-xs text-faint">{timeAgo(item.createdAt)}</span>
      <IconButton label={`Forget “${item.content}”`} onClick={() => remove(item.id)}>
        <Trash2 />
      </IconButton>
    </li>
  );
}
