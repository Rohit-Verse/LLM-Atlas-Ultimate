import { describe, expect, it, vi } from "vitest";
import { withGate, type GateOptions, type RunTool } from "./gate";

const ran = (): RunTool => vi.fn(async () => ({ content: "ran" }));
const gate = (over: Partial<GateOptions> = {}): GateOptions => ({ decide: () => "allow", ...over });

describe("withGate", () => {
  it("runs an allowed call untouched", async () => {
    const run = ran();
    expect(await withGate(run, gate())("t", "{}", "c1")).toEqual({ content: "ran" });
    expect(run).toHaveBeenCalledWith("t", "{}", "c1");
  });

  it("refuses a denied call without running, hooking or asking", async () => {
    const run = ran();
    const preHook = vi.fn(() => null);
    const requestApproval = vi.fn(async () => true);
    const r = await withGate(run, gate({ decide: () => "deny", preHook, requestApproval }))("t", "{}", "c");
    expect(r).toMatchObject({ isError: true, display: "denied by policy" });
    expect(run).not.toHaveBeenCalled();
    expect(preHook).not.toHaveBeenCalled();
    expect(requestApproval).not.toHaveBeenCalled();
  });

  it("applies a hook block before asking, so nobody approves a call that cannot run", async () => {
    const run = ran();
    const requestApproval = vi.fn(async () => true);
    const r = await withGate(
      run,
      gate({ decide: () => "ask", preHook: () => ({ reason: "pattern /rm -rf/" }), requestApproval }),
    )("bash", '{"command":"rm -rf /"}', "c");
    expect(r).toMatchObject({ isError: true, display: "blocked by hook" });
    expect(r.content).toContain("pattern /rm -rf/");
    expect(requestApproval).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it("asks, and runs only on approval", async () => {
    const yes = ran();
    await withGate(yes, gate({ decide: () => "ask", requestApproval: async () => true }))("t", "{}", "c");
    expect(yes).toHaveBeenCalledTimes(1);

    const no = ran();
    const r = await withGate(no, gate({ decide: () => "ask", requestApproval: async () => false }))("t", "{}", "c");
    expect(r).toMatchObject({ isError: true, display: "declined by user" });
    expect(no).not.toHaveBeenCalled();
  });

  it("treats `ask` with nobody to ask as a refusal, not a pass", async () => {
    const run = ran();
    const r = await withGate(run, gate({ decide: () => "ask" }))("t", "{}", "c");
    expect(r.isError).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });

  it("passes the call id to the approval prompt", async () => {
    const requestApproval = vi.fn(async () => true);
    await withGate(ran(), gate({ decide: () => "ask", requestApproval }))("t", '{"a":1}', "call-7");
    expect(requestApproval).toHaveBeenCalledWith("t", '{"a":1}', "call-7");
  });

  it("aborts rather than running when Stop was pressed while the prompt was open", async () => {
    const ctrl = new AbortController();
    const run = ran();
    const gated = withGate(
      run,
      gate({
        decide: () => "ask",
        signal: ctrl.signal,
        requestApproval: async () => {
          ctrl.abort();
          return true;
        },
      }),
    );
    await expect(gated("t", "{}", "c")).rejects.toMatchObject({ name: "AbortError" });
    expect(run).not.toHaveBeenCalled();
  });

  it("appends post-hook output to what the model sees", async () => {
    const r = await withGate(ran(), gate({ postHook: async () => "\n\n[hook → exit 0]" }))("t", "{}", "c");
    expect(r.content).toBe("ran\n\n[hook → exit 0]");
  });

  it("skips the post-hook when the tool failed", async () => {
    const postHook = vi.fn(async () => "x");
    const failing: RunTool = async () => ({ content: "boom", isError: true });
    const r = await withGate(failing, gate({ postHook }))("t", "{}", "c");
    expect(postHook).not.toHaveBeenCalled();
    expect(r.content).toBe("boom");
  });

  it("keeps display and meta from the tool through a post-hook", async () => {
    const run: RunTool = async () => ({ content: "ok", display: "1 file", meta: { path: "a" } });
    const r = await withGate(run, gate({ postHook: async () => "+" }))("t", "{}", "c");
    expect(r).toEqual({ content: "ok+", display: "1 file", meta: { path: "a" } });
  });
});

describe("no, do this instead", () => {
  it("does not run the call, and tells the model what the person wants", async () => {
    const run = ran();
    const r = await withGate(run, gate({ decide: () => "ask", requestApproval: async () => ({ instead: "put it in a draft" }) }))("send_mail", "{}", "c");
    expect(run).not.toHaveBeenCalled();
    expect(r.isError).toBe(true);
    expect(r.content).toContain("put it in a draft");
  });
});
