import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getActivity } from "@/lib/workbench/activity";
import { useTries } from "./runner";
import { defaultConfig } from "./types";

const sse = (...events: object[]) => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), { headers: { "Content-Type": "text/event-stream" } });
const config = () => ({ ...defaultConfig(), models: ["one", "two"] });

beforeEach(() => useTries.setState({ tries: [], running: false }));
afterEach(() => vi.unstubAllGlobals());

it("keeps each model's own answer, and says why one failed", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_: string, init: RequestInit) =>
      JSON.parse(String(init.body)).modelId === "one"
        ? sse({ type: "delta", text: "Hi" }, { type: "usage", promptTokens: 3, completionTokens: 1 }, { type: "done", finishReason: "stop" })
        : sse({ type: "error", message: "Out of order", code: "key_required" }),
    ),
  );
  await useTries.getState().start(config(), {});
  const [a, b] = useTries.getState().tries[0].answers;
  expect(a).toMatchObject({ status: "done", text: "Hi", metrics: { completionTokens: 1 } });
  expect(b).toMatchObject({ status: "failed", error: "Out of order", needsKey: true });
  expect(getActivity()).toEqual([]);
});

it("is under Working now until it is stopped, and keeps what was there", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (_: string, init: RequestInit) =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new TextEncoder().encode('data: {"type":"delta","text":"Half"}\n\n'));
              init.signal!.addEventListener("abort", () => c.error(new DOMException("", "AbortError")));
            },
          }),
        ),
    ),
  );
  const run = useTries.getState().start(config(), {});
  await vi.waitFor(() => expect(useTries.getState().tries[0].answers[0].text).toBe("Half"));
  expect(getActivity()[0]).toMatchObject({ href: "/playground", note: "2 models are answering" });
  useTries.getState().stop();
  await run;
  expect(useTries.getState().running).toBe(false);
  expect(useTries.getState().tries[0].answers.map((a) => a.status)).toEqual(["stopped", "stopped"]);
  expect(getActivity()).toEqual([]);
});
