/**
 * Without a connection, stay where you are.
 *
 * The router asks the server for a page it does not have yet. When that fails
 * it lets the browser load the page instead, and the browser puts its own error
 * page in place of Atlas: chats that are being answered and tasks at work are
 * gone with it. So a page that would be loaded anew while there is no
 * connection is not. What the router can show by itself still opens.
 */

interface Leaving extends Event {
  readonly navigationType: "push" | "replace" | "reload" | "traverse";
  readonly destination: { url: string; sameDocument: boolean };
  readonly downloadRequest: string | null;
}

/**
 * `tell` says why nothing opened. `back` is called once the connection is there
 * again, to make the router forget what it failed to get. Browsers without the
 * Navigation API go on as they always did.
 */
export function stayWhenOffline(tell: () => void, back: () => void): () => void {
  const navigation = (window as unknown as { navigation?: EventTarget }).navigation;
  if (!navigation) return () => {};
  /** The server answered after all: Atlas on one's own computer needs no internet. */
  let there = "";
  const onNavigate = (event: Event) => {
    const e = event as Leaving;
    const { url, sameDocument } = e.destination;
    if (navigator.onLine || sameDocument || !e.cancelable || e.downloadRequest != null) return;
    if (e.navigationType !== "push" && e.navigationType !== "replace") return;
    if (!url.startsWith(`${window.location.origin}/`) || url === there) return;
    e.preventDefault();
    void fetch(url, { method: "HEAD", cache: "no-store" }).then(
      () => {
        there = url;
        window.location.assign(url);
      },
      () => {
        // The router believes it has left, and would load every next page anew.
        // This is what brings it back when somebody returns with the Back button.
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
        window.removeEventListener("online", back);
        window.addEventListener("online", back, { once: true });
        tell();
      },
    );
  };
  navigation.addEventListener("navigate", onNavigate);
  return () => {
    navigation.removeEventListener("navigate", onNavigate);
    window.removeEventListener("online", back);
  };
}
