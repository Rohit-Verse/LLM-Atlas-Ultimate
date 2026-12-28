import { beforeEach, describe, expect, it, vi } from "vitest";

const { places } = vi.hoisted(() => ({ places: new Map<string, unknown>() }));
vi.mock("server-only", () => ({}));
// As Next does it: a place that is taken stays as it is, and what throws is not kept.
vi.mock("next/cache", () => ({
  unstable_cache: (make: () => Promise<unknown>, key: string[]) => async () => {
    const k = `${make.toString()} ${key.join()}`;
    if (!places.has(k)) places.set(k, await make());
    return places.get(k);
  },
}));

type Note = { syncedAt: string; words: string };
const HOUR = 3_600_000;
const T0 = Date.parse("2026-12-28T10:05:00Z");
const note = (words: string): Note => ({ syncedAt: new Date().toISOString(), words });
/** Every call is a server of its own: it remembers nothing of the others. */
const server = async () => (await import("./shared-record")).sharedRecord<Note>("test-1", () => 1);

beforeEach(() => {
  places.clear();
  vi.useFakeTimers({ toFake: ["Date"], now: T0 });
});

describe("what servers share", () => {
  it("one has what another gathered", async () => {
    expect(await (await server()).read(null)).toBeNull();
    await (await server()).write(note("first"));
    expect(await (await server()).read(null)).toMatchObject({ words: "first" });
  });

  it("the newest is read, also hours later, and nobody's newer one is replaced", async () => {
    await (await server()).write(note("first"));
    vi.setSystemTime(T0 + HOUR);
    await (await server()).write(note("second"));
    vi.setSystemTime(T0 + 2 * HOUR);
    expect(await (await server()).read(null)).toMatchObject({ words: "second" });
    const mine = note("mine");
    expect(await (await server()).read(mine)).toBe(mine);
    // A quiet night: what is a day old is still better than nothing.
    vi.setSystemTime(T0 + 26 * HOUR);
    expect(await (await server()).read(null)).toMatchObject({ words: "first" });
  });

  it("who asks while a look is under way gets what it finds", async () => {
    await (await server()).write(note("first"));
    const s = await server();
    const asked = await Promise.all([s.read(null), s.read(null), Promise.resolve().then(() => s.read(null))]);
    expect(asked.map((r) => r?.words)).toEqual(["first", "first", "first"]);
  });

  it("does not look at every question", async () => {
    const s = await server();
    expect(await s.read(null)).toBeNull();
    await (await server()).write(note("first"));
    expect(await s.read(null)).toBeNull();
    vi.setSystemTime(T0 + 5_000);
    expect(await s.read(null)).toMatchObject({ words: "first" });
  });
});
