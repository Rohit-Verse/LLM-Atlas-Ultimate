// Shows the designs on this computer only: node docs/design/choices/serve.mjs
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
const root = dirname(fileURLToPath(import.meta.url));
const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".woff2": "font/woff2", ".jpg": "image/jpeg" };
createServer(async (req, res) => {
  // A story's picture: the live site gives it to its own pages only.
  const asked = new URL(req.url, "http://a");
  const pic = asked.pathname === "/pic" && asked.searchParams.get("u");
  if (pic) {
    const r = await fetch("https://llm-atlas-ultimate-lilac.vercel.app/api/v1/news/image?u=" + encodeURIComponent(pic)).catch(() => null);
    const type = r?.headers.get("content-type") ?? "";
    if (!r?.ok || !type.startsWith("image/")) return void res.writeHead(404).end();
    return void res.writeHead(200, { "Content-Type": type, "Cache-Control": "max-age=86400" }).end(Buffer.from(await r.arrayBuffer()));
  }
  const path = normalize(join(root, decodeURIComponent(new URL(req.url, "http://a").pathname).replace(/\/$/, "/index.html")));
  try {
    if (!path.startsWith(root + sep) || !types[extname(path)]) throw 0;
    const body = await readFile(path);
    res.writeHead(200, { "Content-Type": types[extname(path)], "Cache-Control": "no-store" }).end(body);
  } catch { res.writeHead(404).end("Not found"); }
}).listen(Number(process.env.PORT) || 3230, "127.0.0.1", () => console.log("http://localhost:3230"));
