// Shows the four designs on this computer only: node docs/design/choices/serve.mjs
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
const root = dirname(fileURLToPath(import.meta.url));
const types = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".woff2": "font/woff2", ".jpg": "image/jpeg" };
createServer(async (req, res) => {
  const path = normalize(join(root, decodeURIComponent(new URL(req.url, "http://a").pathname).replace(/\/$/, "/index.html")));
  try {
    if (!path.startsWith(root + sep) || !types[extname(path)]) throw 0;
    const body = await readFile(path);
    res.writeHead(200, { "Content-Type": types[extname(path)], "Cache-Control": "no-store" }).end(body);
  } catch { res.writeHead(404).end("Not found"); }
}).listen(Number(process.env.PORT) || 3230, "127.0.0.1", () => console.log("http://localhost:3230"));
