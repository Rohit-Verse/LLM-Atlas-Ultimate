import { describe, expect, it } from "vitest";
import { chatActivity } from "./activity";
import { NO_CONVERSATION } from "./run-store";

const title = (id: string) => ({ a: "Bike shop" })[id];

describe("what the menu says about chats", () => {
  it("shows one that answers, by its name and address", () => {
    expect(chatActivity({ a: "m1" }, {}, {}, title)).toEqual([{ id: "chat:a", title: "Bike shop", note: "Answering", href: "/chat/a" }]);
  });

  it("says that it waits before anything else it does", () => {
    const [one, ...rest] = chatActivity({ a: "m1" }, { a: { settling: true } }, { a: [{ id: "1", kind: "plan", plan: "" }] }, title);
    expect(one).toMatchObject({ note: "Has a plan for you to read", waiting: true });
    expect(rest).toEqual([]);
  });

  it("goes on showing one whose page is still tried out, and nothing that is over", () => {
    expect(chatActivity({}, { a: { settling: true }, b: {} }, {}, title).map((x) => x.note)).toEqual(["Trying out what it made"]);
  });

  it("leaves out a turn that has no chat yet", () => {
    expect(chatActivity({ [NO_CONVERSATION]: "" }, {}, {}, title)).toEqual([]);
  });
});
