import { describe, expect, it } from "vitest";
import { makeModel, makeSnapshot } from "./__fixtures__/snapshots";
import { oneRowPerModel } from "./variants";

const or = (model: string) => ({ provider: "openrouter" as const, model });
const nim = (model: string) => ({ provider: "nvidia" as const, model });

const saved = () =>
  makeSnapshot(
    [
      makeModel({ id: "qwen", name: "Qwen", routes: [or("qwen/qwen")] }),
      makeModel({ id: "qwenbatch", name: "Qwen (batch)", routes: [or("qwen/qwen:batch")] }),
      makeModel({ id: "qwentee", name: "Qwen (TEE)", routes: [or("qwen/qwen:tee")] }),
      makeModel({ id: "toolcall", name: "Toolcall (free)", routes: [or("s/toolcall:free"), or("s/toolcall")] }),
      makeModel({ id: "super-vl", name: "Super VL", routes: [or("nvidia/super-vl:free"), or("nvidia/super-vl")] }),
      makeModel({ id: "super-vl-120b-a12b", name: "Super VL 120B A12b", routes: [nim("nvidia/super-vl-120b-a12b")] }),
      makeModel({ id: "opus-latest", name: "Opus Latest", routes: [or("~anthropic/opus-latest")] }),
      makeModel({ id: "flash", name: "Flash", routes: [or("~deepseek/flash-latest"), or("deepseek/flash")] }),
      makeModel({ id: "helium-latest", name: "Helium Latest", blurb: "This model always redirects to the latest Helium.", routes: [or("~google/helium-latest"), or("google/helium")] }),
      makeModel({ id: "heliumbatch", name: "Helium (batch)", routes: [or("google/helium:batch")] }),
      makeModel({ id: "switchyard", name: "Switchyard", routes: [or("nvidia/switchyard")] }),
      makeModel({ id: "lonelybatch", name: "Lonely (batch)", routes: [or("x/lonely:batch")] }),
    ],
    { aliases: { "qwen-old": "qwenbatch" } },
  );

describe("oneRowPerModel", () => {
  it("folds listings of the same model into it and keeps old links working", () => {
    const out = oneRowPerModel(saved());
    expect(out.models.map((m) => m.id)).toEqual(["qwen", "toolcall", "super-vl", "flash", "helium-latest", "lonelybatch"]);
    expect(out.aliases).toMatchObject({ qwenbatch: "qwen", qwentee: "qwen", "super-vl-120b-a12b": "super-vl", "qwen-old": "qwen" });
  });

  it("gives a model the route its other listing had, but never a batch route", () => {
    const out = oneRowPerModel(saved());
    const by = Object.fromEntries(out.models.map((m) => [m.id, m.routes.map((r) => r.model)]));
    expect(by["super-vl"][0]).toBe("nvidia/super-vl-120b-a12b");
    expect(by.qwen).toEqual(["qwen/qwen"]);
    expect(by.flash).toEqual(["deepseek/flash"]);
  });

  it("keeps the price out of the name", () => {
    expect(oneRowPerModel(saved()).models.find((m) => m.id === "toolcall")!.name).toBe("Toolcall");
  });

  it("keeps a real model that was filed under its moving name", () => {
    const helium = oneRowPerModel(saved()).models.find((m) => m.id === "helium-latest")!;
    expect(helium).toMatchObject({ name: "Helium", blurb: "", routes: [or("google/helium")] });
  });

  it("recounts, and changes nothing the second time", () => {
    const once = oneRowPerModel(saved());
    expect(once.stats.models).toBe(once.models.length);
    expect(oneRowPerModel(once)).toBe(once);
  });

  it("leaves a clean catalogue alone, down to its version", () => {
    const clean = makeSnapshot([makeModel({ id: "a" }), makeModel({ id: "b" })]);
    const out = oneRowPerModel(clean);
    expect(out.models).toBe(clean.models);
    expect(out.version).toBe(clean.version);
  });
});
