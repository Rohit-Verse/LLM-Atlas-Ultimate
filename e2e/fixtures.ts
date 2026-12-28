import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test as base, expect, type Page } from "@playwright/test";
import type { WireEvent } from "../lib/agent-core/loop";

/**
 * Shared fixtures.
 *
 * `pageErrors` collects uncaught exceptions and console errors for the test's
 * page; `expectNoErrors()` fails the test if any appeared. A page that renders
 * but throws in an effect is a broken page, and only the browser sees it.
 */

/** Console noise that is not an app defect. */
const IGNORED = [
  /Failed to load resource: the server responded with a status of 4\d\d/,
  /favicon/i,
  /Download the React DevTools/,
];

export const test = base.extend<{ pageErrors: string[] }>({
  pageErrors: async ({ page }, provide) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      const text = m.text();
      if (IGNORED.some((r) => r.test(text))) return;
      errors.push(`console: ${text}`);
    });
    await provide(errors);
  },
});

export { expect };

export function expectNoErrors(errors: string[]) {
  expect(errors, errors.join("\n")).toEqual([]);
}

/**
 * The page reacts to what is done to it. It is there to be seen before that, and
 * a person cannot reach the picker for files until the button for it works. A
 * test can. The microphone is offered only once the page is awake.
 */
export const awake = (page: Page) => expect(page.getByRole("button", { name: "Dictate" }).first()).toBeVisible({ timeout: 20_000 });

/** One SSE frame in the router's wire format. */
const frame = (e: unknown) => `data: ${JSON.stringify(e)}\n\n`;

export interface Asked {
  /** The newest message, without what was attached to it. */
  last: string;
  /** All that was sent, as text. */
  all: string;
  system: string;
  tools: string[];
  /** How many pictures came with it. */
  pictures: number;
  /** The page has gone, or somebody pressed Stop. */
  gone: AbortSignal;
}

/** What Chat asks a model for itself, beside the answer. Not what a test is about. */
const ON_THE_SIDE = { "You name conversations": "A chat with a name", "You decide what is worth remembering": "[]" };

const asText = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((p: { text?: string }) => p.text ?? "").join("\n") : "";

/**
 * A model that says what the test wants, when the test wants it.
 *
 * Whether an answer can be stopped, left or added to only shows while it is
 * being written, and for that it has to arrive piece by piece: from a server of
 * the test's own, to which the browser is sent on without the app noticing.
 */
export async function scriptedModel(page: Page, answer: (asked: Asked) => Iterable<WireEvent> | AsyncIterable<WireEvent>) {
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", async () => {
      const { messages = [], tools = [] } = JSON.parse(raw || "{}") as { messages?: { role: string; content: unknown }[]; tools?: { function: { name: string } }[] };
      const gone = new AbortController();
      res.on("close", () => gone.abort());
      const system = asText(messages[0]?.content);
      const asked = { last: asText(messages.at(-1)?.content), all: messages.map((m) => asText(m.content)).join("\n\n"), system, tools: tools.map((t) => t.function.name), pictures: raw.split('"type":"image_url"').length - 1, gone: gone.signal };
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache" });
      res.write(frame({ type: "meta", provider: "e2e" }));
      const aside = Object.entries(ON_THE_SIDE).find(([begins]) => system.startsWith(begins));
      for await (const event of aside ? [{ type: "delta", text: aside[1] } as const] : answer(asked)) {
        if (gone.signal.aborted) return;
        res.write(frame(event));
      }
      res.end(frame({ type: "done", finishReason: "stop" }));
    });
  });
  await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
  page.on("close", () => server.close());
  // Without a provider Chat asks for a key, and rightly so.
  await page.route("**/api/v1/providers", (route) => route.fulfill({ json: { any: true, freeReady: true, servePaid: false, configured: ["nvidia"], freeCeilingPerM: 0, providers: [{ id: "nvidia", name: "NVIDIA NIM", configured: true }] } }));
  await page.route("**/api/v1/router/chat", (route) => route.continue({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/` }));
}

/** Something that is waited for, and what lets it go. */
export function gate() {
  let go!: () => void;
  const until = new Promise<void>((r) => (go = r));
  return { until, go };
}
