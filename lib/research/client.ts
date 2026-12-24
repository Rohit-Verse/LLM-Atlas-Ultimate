import { useKeysStore } from "@/lib/store/keys-store";
import { useSettingsStore } from "@/lib/store/settings-store";
import type { FetchedPage } from "@/lib/chat/tools";
import type { WebAnswer } from "./search";

/** One web page as text, through Atlas's own route, which refuses private addresses. It never throws. */
export async function readPage(url: string): Promise<FetchedPage | { error: string }> {
  try {
    const res = await fetch("/api/v1/fetch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const j = (await res.json()) as Partial<FetchedPage> & { error?: string };
    if (!res.ok || j.error) return { error: j.error ?? `The page could not be read (${res.status}).` };
    return { url: j.url ?? url, title: j.title ?? "", content: j.content ?? "", contentType: j.contentType, truncated: j.truncated };
  } catch {
    return { error: "The request for the page did not complete." };
  }
}

/** A search of the web from the browser, with the service that is set. It never throws, and says why when nothing came back. */
export async function searchFromHere(query: string, count = 5): Promise<WebAnswer> {
  const key = useKeysStore.getState().searchKey;
  try {
    const res = await fetch("/api/v1/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(key ? { "x-search-key": key } : {}) },
      body: JSON.stringify({ query, count, provider: useSettingsStore.getState().searchProvider }),
    });
    const j = (await res.json()) as Partial<WebAnswer>;
    return {
      sources: Array.isArray(j.sources) ? j.sources : [],
      error: typeof j.error === "string" ? j.error : undefined,
      note: typeof j.note === "string" ? j.note : undefined,
    };
  } catch {
    return { sources: [], error: "The search request did not complete." };
  }
}
