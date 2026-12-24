import { fireEvent, render, screen, waitFor } from "@/components/test-render";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useKeysStore } from "@/lib/store/keys-store";
import { ConnectKeyDialog } from "./connect-key-dialog";

const says = (answer: object) => vi.fn(async (_url: string, _init?: RequestInit) => Response.json(answer));
const type = (key: string) => fireEvent.change(screen.getByLabelText("Key"), { target: { value: key } });
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const saved = () => useKeysStore.getState().providerKeys.openrouter;

beforeEach(() => {
  useKeysStore.setState({ providerKeys: {}, keysPresent: [], keyModalOpen: true, keyModalProvider: "openrouter" });
});
afterEach(() => vi.unstubAllGlobals());

describe("adding a key", () => {
  it("says what it gives, and where to get one", () => {
    render(<ConnectKeyDialog />);
    expect(screen.getByRole("dialog", { name: "Add your OpenRouter key" })).toBeTruthy();
    expect(screen.getByText(/free models need no card: up to 20 requests a minute and 50 a day\. The others are charged/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Get one at openrouter\.ai/ }).getAttribute("href")).toContain("openrouter.ai");
  });

  it("keeps a key that works, after asking the provider", async () => {
    const fetched = says({ ok: true });
    vi.stubGlobal("fetch", fetched);
    render(<ConnectKeyDialog />);
    type("  sk-or-good ");
    press("Check and save");
    await waitFor(() => expect(saved()).toBe("sk-or-good"));
    expect(fetched.mock.calls[0][0]).toContain("provider=openrouter");
    expect(fetched.mock.calls[0][1]?.headers).toEqual({ "x-atlas-key-openrouter": "sk-or-good" });
    expect(useKeysStore.getState().keyModalOpen).toBe(false);
  });

  it("does not keep one that was refused, and says so", async () => {
    vi.stubGlobal("fetch", says({ ok: false, error: "OpenRouter did not accept this key." }));
    render(<ConnectKeyDialog />);
    type("sk-or-bad");
    press("Check and save");
    expect(await screen.findByText("OpenRouter did not accept this key.")).toBeTruthy();
    expect(saved()).toBeUndefined();
    expect(screen.queryByRole("button", { name: "Save it anyway" })).toBeNull();
  });

  it("can be kept unchecked when nobody could be asked", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    render(<ConnectKeyDialog />);
    type("sk-or-maybe");
    press("Check and save");
    await screen.findByRole("button", { name: "Save it anyway" });
    press("Save it anyway");
    expect(saved()).toBe("sk-or-maybe");
  });

  it("can be taken away again", () => {
    useKeysStore.setState({ providerKeys: { openrouter: "sk-or-mine" }, keysPresent: ["openrouter"] });
    render(<ConnectKeyDialog />);
    expect(screen.getByText("In use")).toBeTruthy();
    press("Remove it");
    expect(saved()).toBeUndefined();
  });
});
