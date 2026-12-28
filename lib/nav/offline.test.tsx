import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stayWhenOffline } from "./offline";

const navigation = new EventTarget();
const tell = vi.fn();
const back = vi.fn();
let stop = () => {};
let online = false;

function leave(url: string, more: object = {}): Event {
  const e = new Event("navigate", { cancelable: true });
  Object.assign(e, { navigationType: "push", destination: { url: new URL(url, window.location.origin).href, sameDocument: false }, downloadRequest: null, ...more });
  navigation.dispatchEvent(e);
  return e;
}

beforeEach(() => {
  vi.clearAllMocks();
  online = false;
  vi.stubGlobal("navigation", navigation);
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new TypeError("Failed to fetch"))));
  vi.stubGlobal("PageTransitionEvent", class extends Event {});
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  stop = stayWhenOffline(tell, back);
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("without a connection", () => {
  it("a page that would be loaded anew is not, and it is said why", async () => {
    expect(leave("/news").defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(tell).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("online"));
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("leaves alone what the router shows itself, a reload, a download and other sites", () => {
    expect(leave("/news", { destination: { url: `${window.location.origin}/news`, sameDocument: true } }).defaultPrevented).toBe(false);
    expect(leave("/news", { navigationType: "reload" }).defaultPrevented).toBe(false);
    expect(leave("/news", { downloadRequest: "a.txt" }).defaultPrevented).toBe(false);
    expect(leave("https://example.com/").defaultPrevented).toBe(false);
  });

  it("does nothing while there is one", () => {
    online = true;
    expect(leave("/news").defaultPrevented).toBe(false);
  });
});
