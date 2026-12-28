/**
 * Two windows of Atlas, one storage.
 *
 * zustand's `persist` writes a store whole. A window that still held the state
 * from before would write that back, and what the other window had saved since
 * (a project, a prompt, a lesson done) was gone without a word. So each window
 * takes over what another one saves as soon as it is saved.
 */

interface Persisted<T> {
  getState: () => T;
  setState: (next: Partial<T>) => void;
  persist: { getOptions: () => { name?: string }; rehydrate: () => Promise<void> | void };
}

interface How<T> {
  /** At work on what it holds, so nothing is replaced under it. */
  busy?: (state: T) => boolean;
  /** Only this much is shared. The rest is what this window is working on. */
  only?: readonly (keyof T)[];
}

export function followOtherWindows<T>(store: Persisted<T>, { busy, only }: How<T> = {}): void {
  if (typeof window === "undefined") return;
  // It is told to every window but the one that wrote.
  window.addEventListener("storage", (e) => {
    if (e.storageArea !== localStorage || e.key !== store.persist.getOptions().name || !e.newValue) return;
    if (busy?.(store.getState())) return;
    if (!only) return void store.persist.rehydrate();
    let saved: Partial<T>;
    try {
      saved = (JSON.parse(e.newValue) as { state: Partial<T> }).state;
    } catch {
      return;
    }
    const now = store.getState();
    // Setting it writes it, and the other window would answer that. The same is not set again.
    const news = only.filter((k) => saved[k] !== undefined && JSON.stringify(saved[k]) !== JSON.stringify(now[k]));
    if (news.length) store.setState(Object.fromEntries(news.map((k) => [k, saved[k]])) as Partial<T>);
  });
}
