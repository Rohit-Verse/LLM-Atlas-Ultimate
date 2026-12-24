import { beforeEach, describe, expect, it, vi } from "vitest";
import { getActivity, notify, onNotice, publishActivity, subscribeActivity } from "./activity";

const at = (id: string, waiting?: boolean) => ({ id, title: id, note: "", href: "/", ...(waiting && { waiting }) });

beforeEach(() => {
  for (const s of ["chat", "code", "compare"] as const) publishActivity(s, []);
});

describe("what is at work", () => {
  it("puts together what each part says, those that wait first", () => {
    publishActivity("compare", [at("c")]);
    publishActivity("chat", [at("a")]);
    publishActivity("code", [at("b", true)]);
    expect(getActivity().map((x) => x.id)).toEqual(["b", "a", "c"]);
  });

  it("keeps the same list until something changes, so nothing is drawn again for nothing", () => {
    const told = vi.fn();
    const stop = subscribeActivity(told);
    publishActivity("chat", [at("a")]);
    const list = getActivity();
    publishActivity("chat", [at("a")]);
    expect(getActivity()).toBe(list);
    expect(told).toHaveBeenCalledTimes(1);
    stop();
    publishActivity("chat", []);
    expect(told).toHaveBeenCalledTimes(1);
  });

  it("passes a notice on to who listens", () => {
    const heard = vi.fn();
    const stop = onNotice(heard);
    notify({ text: "Ready", href: "/chat/a" });
    stop();
    notify({ text: "Later", href: "/" });
    expect(heard.mock.calls.map(([n]) => n.text)).toEqual(["Ready"]);
  });
});
