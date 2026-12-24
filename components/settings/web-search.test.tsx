import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import { WebSearchSettings } from "@/components/settings/web-search";
import { useKeysStore } from "@/lib/store/keys-store";
import { useSettingsStore } from "@/lib/store/settings-store";

beforeEach(() => {
  useSettingsStore.getState().set({ searchProvider: "duckduckgo" });
  useKeysStore.getState().setSearchKey("");
});

it("needs nothing for the built-in search, and a key for the others", () => {
  render(<WebSearchSettings />);
  expect(screen.queryByLabelText(/Your key for/)).toBeNull();
  fireEvent.click(screen.getByRole("radio", { name: "Tavily" }));
  const field = screen.getByLabelText(/Your key for Tavily/);
  expect(field.getAttribute("type")).toBe("password");
  fireEvent.change(field, { target: { value: " tvly-1 " } });
  expect(useKeysStore.getState().searchKey).toBe("tvly-1");
});

it("never hands one service the key of another", () => {
  useSettingsStore.getState().set({ searchProvider: "tavily" });
  useKeysStore.getState().setSearchKey("tvly-1");
  render(<WebSearchSettings />);
  fireEvent.click(screen.getByRole("radio", { name: "Tavily" }));
  expect(useKeysStore.getState().searchKey).toBe("tvly-1");
  fireEvent.click(screen.getByRole("radio", { name: "Brave Search" }));
  expect(useKeysStore.getState().searchKey).toBe("");
});
