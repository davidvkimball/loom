// Shared by scripts/shots.mjs: a static server for dist/ (with the bot's /__done report) and a muted headless Chromium.
// playwright-core comes from the page-check cache (~/.cache/page-check), as in the other entries.
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, extname, resolve } from "node:path";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
const require = createRequire(join(homedir(), ".cache/page-check/package.json"));
export const { chromium } = require("playwright-core");
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2" };
export async function serve(dir) {
  const dist = resolve(dir);
  const reports = [];
  const server = createServer((req, res) => {
    const url = req.url ?? "/";
    if (url === "/__done") { let b = ""; req.on("data", c => b += c); req.on("end", () => { reports.push(b); res.writeHead(204).end(); }); return; }
    let p = join(dist, decodeURIComponent(url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
    if (!p.startsWith(dist) || !existsSync(p)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { "content-type": types[extname(p)] ?? "application/octet-stream" }).end(readFileSync(p));
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  return { base: `http://127.0.0.1:${server.address().port}/`, reports, close: () => server.close() };
}
export const launch = (extra = []) => chromium.launch({ executablePath: "/usr/bin/chromium", headless: true, args: ["--mute-audio", ...extra] });
