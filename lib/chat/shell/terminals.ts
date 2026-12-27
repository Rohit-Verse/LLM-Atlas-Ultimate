/** The terminals of each chat, for as long as the page is open. */
import { pythonFor } from "@/lib/chat/exec/runtime";
import { TerminalBus } from "@/lib/terminal/bus";
import { Terminals } from "@/lib/terminal/terminals";

interface OfChat {
  terminals: Terminals;
  atlas: TerminalBus;
  connected: boolean;
}

const chats = new Map<string, OfChat>();
const NOBODY = "";

function of(chat: string | null): OfChat {
  const id = chat ?? NOBODY;
  let t = chats.get(id);
  if (!t) chats.set(id, (t = { terminals: new Terminals(), atlas: new TerminalBus(), connected: false }));
  return t;
}

/** The person's own, on the files of this chat. Before the first message there is no chat to keep a file in. */
export function chatTerminals(chat: string | null, onChanged: (chat: string) => void): Terminals {
  const t = of(chat);
  if (chat && !t.connected) {
    t.connected = true;
    t.terminals.connect(async (onData, size) => {
      const [{ openChatShell }, { filesInShell }] = await Promise.all([import("./shell"), import("./files")]);
      return openChatShell({ ...filesInShell(chat), python: () => pythonFor(chat), onChanged: () => onChanged(chat) }, onData, size);
    });
  }
  return t.terminals;
}

/** What Atlas ran in it. */
export const chatAtlasBus = (chat: string | null): TerminalBus => of(chat).atlas;

const MOST_LINES = 12;

/** A script before what it prints, as a terminal would have it: its beginning, if it is long. */
export function showScript(chat: string, args: string): void {
  let code = "";
  try {
    code = String((JSON.parse(args) as { code?: unknown }).code ?? "");
  } catch {
    return;
  }
  const lines = code.trimEnd().split("\n");
  const more = lines.length - MOST_LINES;
  chatAtlasBus(chat).writeAgent(`${lines.slice(0, MOST_LINES).map((l) => `>>> ${l}`).join("\n")}\n${more > 0 ? `[${more} more lines]\n` : ""}`);
}

export function forgetTerminals(chat: string): void {
  chats.get(chat)?.terminals.reset();
  chats.delete(chat);
}
