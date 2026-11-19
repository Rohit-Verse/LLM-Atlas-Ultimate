/**
 * Navigation between an artifact frame and the Atlas browser hosting it.
 *
 * An artifact document is a `srcdoc` at an opaque origin, and its base URL is
 * inherited from Atlas. Left alone, a link to a sibling page —
 * `<a href="about.html">` — resolves against Atlas's own route and navigates
 * the frame to Atlas's 404 page, and a link to the web navigates the little
 * frame away from the project with no way back. So the frame hands every
 * page-changing link to the host, which builds the target page or opens the
 * web page in its own view, and keeps the host's address bar current.
 *
 * Two message shapes, both `postMessage` with targetOrigin "*" because the
 * frame's origin is "null":
 *
 *  - frame → host: `{ protocol, kind: "open", href }` for a link the host should
 *    follow, and `{ protocol, kind: "location", hash, title, initial }` when the
 *    page loads or its fragment changes (hash routers).
 *  - host → frame: `{ protocol, kind: "hash", hash }` to move the page's own
 *    fragment, which is how Back and Forward work inside a hash-routed app
 *    without rebuilding it.
 *
 * Every message from a frame is untrusted input: the host binds the listener to
 * one frame's window and only ever reads two short strings out of it.
 */

export const NAV_PROTOCOL = "atlas-artifact-nav";

const MAX_HREF = 2048;
const MAX_TITLE = 200;

export function navClientScript(): string {
  return `<script>(function(){
  var P=${JSON.stringify(NAV_PROTOCOL)};
  function post(m){m.protocol=P;try{parent.postMessage(m,'*')}catch(e){}}
  function where(initial){post({kind:'location',hash:String(location.hash||''),title:String(document.title||''),initial:!!initial})}
  // Bubbling, on the document: a router's own <Link> handler runs first and
  // calls preventDefault, and such a click is the app's to handle, not ours.
  document.addEventListener('click',function(e){
    if(e.defaultPrevented||e.button!==0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;
    var t=e.target,a=t&&t.closest?t.closest('a[href]'):null;
    if(!a||a.hasAttribute('download'))return;
    var href=a.getAttribute('href')||'';
    if(!href)return;
    // A fragment link is followed here, by hand. Left to the browser it
    // resolves against the base URL — Atlas's, inherited by srcdoc — and
    // navigates the frame to an Atlas page instead of scrolling. Setting
    // location.hash works against this document's own URL.
    if(href.charAt(0)==='#'){
      e.preventDefault();
      if(href==='#'){window.scrollTo(0,0);return}
      if(location.hash===href){var el=document.getElementById(decodeURIComponent(href.slice(1)));if(el&&el.scrollIntoView)el.scrollIntoView();return}
      location.hash=href;
      return;
    }
    if(/^(mailto|tel|sms|javascript|data|blob|about):/i.test(href))return;
    e.preventDefault();
    post({kind:'open',href:href});
  });
  // A form nothing handled would submit to Atlas's URL, for the same reason.
  // A static page has nowhere to send it, so the submission stops here.
  document.addEventListener('submit',function(e){if(!e.defaultPrevented)e.preventDefault()});
  // window.open to the web: shown in the Atlas browser rather than as a popup
  // that inherits this sandbox and cannot run most sites.
  var wo=window.open;
  window.open=function(u){
    var s=u==null?'':String(u);
    if(/^https?:\\/\\//i.test(s)){post({kind:'open',href:s});return null}
    return wo.apply(window,arguments);
  };
  window.addEventListener('message',function(e){
    var d=e.data;
    if(e.source!==parent||!d||d.protocol!==P||d.kind!=='hash')return;
    var h=String(d.hash||'');
    if(h===location.hash)return;
    location.hash=h;
  });
  window.addEventListener('hashchange',function(){where(false)});
  window.addEventListener('popstate',function(){where(false)});
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',function(){where(true)});
  else where(true);
  // Titles set by script after load (React apps) are picked up once more.
  window.addEventListener('load',function(){setTimeout(function(){where(false)},300)});
})();</script>`;
}

export type NavMessage =
  | { kind: "open"; href: string }
  | { kind: "location"; hash: string; title: string; initial: boolean };

/** Validate one message from a frame. Anything malformed is dropped, not repaired. */
export function readNavMessage(data: unknown): NavMessage | null {
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (d.protocol !== NAV_PROTOCOL) return null;
  if (d.kind === "open") {
    if (typeof d.href !== "string" || !d.href || d.href.length > MAX_HREF) return null;
    return { kind: "open", href: d.href };
  }
  if (d.kind === "location") {
    if (typeof d.hash !== "string" || d.hash.length > MAX_HREF) return null;
    if (d.hash && !d.hash.startsWith("#")) return null;
    const title = typeof d.title === "string" ? d.title.slice(0, MAX_TITLE) : "";
    return { kind: "location", hash: d.hash, title, initial: d.initial === true };
  }
  return null;
}

/** Listen to one frame's navigation messages. Returns the teardown. */
export function attachArtifactNavListener(
  frame: HTMLIFrameElement,
  onMessage: (m: NavMessage) => void,
): () => void {
  const listener = (event: MessageEvent) => {
    if (!event.source || event.source !== frame.contentWindow) return;
    const m = readNavMessage(event.data);
    if (m) onMessage(m);
  };
  window.addEventListener("message", listener);
  return () => window.removeEventListener("message", listener);
}

/** Move the frame's fragment without reloading it. */
export function sendFrameHash(frame: HTMLIFrameElement, hash: string): void {
  frame.contentWindow?.postMessage({ protocol: NAV_PROTOCOL, kind: "hash", hash }, "*");
}
