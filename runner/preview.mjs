/**
 * Pages of this computer, made fit to be shown inside Atlas.
 *
 * `throughTo(port)`: a server of the person's own, passed on as it is, with
 * two differences: it may stand in a frame of Atlas's protected pages, and it
 * carries the small script Atlas sees and uses pages with. The server itself
 * is not changed and knows nothing of it.
 *
 * `site(files)`: pages Atlas sends, with an address of their own, for Chrome.
 *
 * Both listen on this computer only, and answer nobody who calls them by
 * another name.
 */
import http from "node:http";
import net from "node:net";
import { answersAt } from "./programs.mjs";

const SCRIPT_PATH = "/__atlas/page.js";
const HEAD_ROOM = 64 * 1024;

const TYPES = { html: "text/html", htm: "text/html", js: "text/javascript", mjs: "text/javascript", css: "text/css", json: "application/json", svg: "image/svg+xml", txt: "text/plain", md: "text/plain", xml: "application/xml", csv: "text/csv", webmanifest: "application/manifest+json" };
const PICTURES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif", ico: "image/x-icon", woff: "font/woff", woff2: "font/woff2", ttf: "font/ttf", mp3: "audio/mpeg", wav: "audio/wav", mp4: "video/mp4", webm: "video/webm", pdf: "application/pdf", wasm: "application/wasm" };

/** Listen under the name localhost, whichever of its two addresses is asked for. */
async function listen(make) {
  const first = make();
  await new Promise((ok, no) => {
    first.once("error", no);
    first.listen(0, "127.0.0.1", ok);
  });
  const { port } = first.address();
  const second = make();
  await new Promise((ok) => {
    second.once("error", () => ok());
    second.listen(port, "::1", ok);
  });
  const servers = [first, second];
  return {
    port,
    close: () =>
      servers.forEach((s) => {
        s.close();
        s.closeAllConnections?.();
      }),
  };
}

const ours = (host, port) => [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`].includes(String(host ?? "").toLowerCase());

/** A policy that keeps strangers from framing the page would keep Atlas from it too. The rest of it stays. */
function relaxed(policy) {
  let nonce;
  const kept = String(policy)
    .split(";")
    .map((d) => d.trim())
    .filter((d) => d && !/^frame-ancestors\b/i.test(d))
    .map((d) => {
      if (!/^(script-src|script-src-elem|default-src)\s/i.test(d)) return d;
      nonce ??= /'nonce-([^']+)'/.exec(d)?.[1];
      return /'none'/.test(d) ? d.replace("'none'", "'self'") : /'self'/.test(d) ? d : `${d} 'self'`;
    });
  return { policy: kept.join("; "), nonce };
}

/** Puts a tag right after the opening of the head, wherever in the stream that is. */
function putInto(res, tag) {
  let held = "";
  let done = false;
  const place = (last) => {
    const m = /<head(\s[^>]*)?>/i.exec(held);
    if (!m && !last && held.length < HEAD_ROOM) return;
    const at = m ? m.index + m[0].length : (/<html(\s[^>]*)?>/i.exec(held)?.[0].length ?? 0) + Math.max(0, held.search(/<html(\s[^>]*)?>/i));
    res.write(held.slice(0, at) + tag + held.slice(at), "latin1");
    held = "";
    done = true;
  };
  return {
    // Byte for byte: every letter outside ASCII passes through untouched.
    write(d) {
      if (done) return res.write(d);
      held += d.toString("latin1");
      place(false);
    },
    end() {
      if (!done) place(true);
      res.end();
    },
  };
}

export async function throughTo(target, script) {
  let host = await answersAt(target);
  if (!host) return null;
  let port = 0;
  const own = () => `http://localhost:${port}`;
  const real = `http://localhost:${target}`;
  let code = script;

  const outward = (headers) => {
    const h = { ...headers, host: `localhost:${target}`, "accept-encoding": "identity" };
    if (h.origin && /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(h.origin)) h.origin = real;
    if (h.referer) h.referer = String(h.referer).replace(/^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):\d+/, real);
    return h;
  };

  const answer = (req, res) => {
    if (!ours(req.headers.host, port)) return res.writeHead(403).end();
    if (req.url === SCRIPT_PATH) {
      return res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "same-origin" }).end(code);
    }
    const ask = http.request({ host, port: target, method: req.method, path: req.url, headers: outward(req.headers) }, (from) => {
      const h = { ...from.headers };
      if (h.location) h.location = String(h.location).replace(/^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d+)/, (all, _h, p) => (Number(p) === target ? own() : all));
      const page = /^text\/html\b/i.test(String(h["content-type"] ?? "")) && !h["content-encoding"];
      if (!page) {
        res.writeHead(from.statusCode ?? 502, h);
        from.pipe(res);
        return;
      }
      delete h["x-frame-options"];
      delete h["content-length"];
      let nonce;
      for (const name of ["content-security-policy", "content-security-policy-report-only"]) {
        if (!h[name]) continue;
        const r = relaxed(h[name]);
        nonce ??= r.nonce;
        if (r.policy) h[name] = r.policy;
        else delete h[name];
      }
      if (h["cross-origin-embedder-policy"] !== "require-corp") h["cross-origin-embedder-policy"] = "credentialless";
      h["cross-origin-resource-policy"] = "cross-origin";
      res.writeHead(from.statusCode ?? 200, h);
      if (req.method === "HEAD" || from.statusCode === 304) return res.end();
      const into = putInto(res, `<script src="${SCRIPT_PATH}"${nonce ? ` nonce="${nonce}"` : ""}></script>`);
      from.on("data", (d) => into.write(d));
      from.on("end", () => into.end());
      from.on("error", () => res.end());
    });
    ask.on("error", async () => {
      // A server that is started again may come back on the other address.
      host = (await answersAt(target)) ?? host;
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(`Nothing answers on port ${target}.`);
    });
    req.pipe(ask);
  };

  // A dev server tells its page about changes over a socket: that is passed on as it is.
  const upgrade = (req, socket, first) => {
    if (!ours(req.headers.host, port)) return socket.destroy();
    const to = net.connect(target, host, () => {
      const h = outward(req.headers);
      delete h["accept-encoding"];
      to.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
      if (first.length) to.write(first);
      to.pipe(socket);
      socket.pipe(to);
    });
    to.on("error", () => socket.destroy());
    socket.on("error", () => to.destroy());
  };

  const at = await listen(() => http.createServer(answer).on("upgrade", upgrade));
  port = at.port;
  return { url: `${own()}/`, close: at.close, use: (s) => (code = s) };
}

/**
 * Pages under an address of their own. `files` may be put in place of others at any time.
 *
 * @param {(path: string) => Promise<Buffer | null>} [folder] What is not among them, such as a picture.
 */
export async function site(folder) {
  let files = new Map();
  let port = 0;
  const at = await listen(() =>
    http.createServer(async (req, res) => {
      if (!ours(req.headers.host, port)) return res.writeHead(403).end();
      let path = "";
      try {
        path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname).slice(1);
      } catch {
        /* no such page */
      }
      const name = [path, `${path}index.html`, `${path}/index.html`, `${path}.html`].find((p) => files.has(p));
      const more = name === undefined && path ? await folder?.(path).catch(() => null) : null;
      if (more) {
        const type = TYPES[path.split(".").pop()?.toLowerCase() ?? ""] ?? PICTURES[path.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream";
        return res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).end(more);
      }
      if (name === undefined) return res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end(`There is no ${path || "index.html"} in this project.`);
      const type = TYPES[name.split(".").pop()?.toLowerCase() ?? ""] ?? "text/plain";
      res.writeHead(200, { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }).end(files.get(name));
    }),
  );
  port = at.port;
  return { url: `http://localhost:${port}/`, close: at.close, put: (f) => (files = new Map(Object.entries(f))) };
}
