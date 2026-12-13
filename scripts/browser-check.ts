// Plays a song in headless Firefox with the game's built-in test bot, waits
// for the game to report its tally, and saves a screenshot.
//
//   pnpm build && node scripts/browser-check.ts <perfect|sloppy|menu|cover|audio> <song-id> <out.png> [width] [height] [freezeBar]
//
// "menu" loads the start screen and shoots it without playing.
// Exit code 0 only if the game reported back (and, for perfect, graded Fine).
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, extname } from "node:path";

const [mode = "perfect", songId = "linen", outArg = "shot.png", wArg = "480", hArg = "900", freeze = "-1"] = process.argv.slice(2);
const width = Number(wArg), height = Number(hArg);
const out = resolve(outArg);
const dist = resolve("dist");
const types: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png" };
let report = null as string | null;

const server = createServer((req, res) => {
  const url = req.url ?? "/";
  if (url === "/__done") {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => { report ??= body; res.writeHead(204).end(); });
    return;
  }
  let path = join(dist, decodeURIComponent(url.split("?")[0]));
  if (path.endsWith("/")) path += "index.html";
  if (!path.startsWith(dist) || !existsSync(path)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": types[extname(path)] ?? "application/octet-stream" }).end(readFileSync(path));
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const port = (server.address() as { port: number }).port;

const profile = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "loom-fox-"));
writeFileSync(join(profile, "user.js"), 'user_pref("media.autoplay.default", 0);\nuser_pref("media.autoplay.blocking_policy", 0);\nuser_pref("media.autoplay.block-webaudio", false);\nuser_pref("media.cubeb.force_null_context", true);\n');
const started = Date.now();
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const foxEnv = { ...process.env, MOZ_DISABLE_CONTENT_SANDBOX: "1", HOME: process.env.TMPDIR ?? tmpdir() };

async function connect(attempt: number) {
  const dport = 9400 + attempt + Math.floor(Math.random() * 400);
  const fox = spawn("firefox", ["--headless", "--no-remote", "--profile", profile, "--remote-debugging-port", String(dport), "--width", String(width), "--height", String(height)], { stdio: "ignore", env: foxEnv });
  await pause(6000);
  const ws = new globalThis.WebSocket(`ws://127.0.0.1:${dport}/session`);
  let id = 0;
  const waiting = new Map<number, (m: any) => void>();
  ws.onmessage = (event) => {
    const msg = JSON.parse(String(event.data));
    waiting.get(msg.id)?.(msg);
  };
  const call = (method: string, params: object = {}, ms = 15000) => new Promise<any>((done, fail) => {
    id += 1;
    waiting.set(id, done);
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => fail(new Error(`${method} timed out`)), ms);
  });
  try {
    await new Promise((done, fail) => { ws.onopen = done; ws.onerror = fail; });
    await call("session.new", { capabilities: {} }, 12000);
    return { fox, ws, call };
  } catch (e) {
    console.log(`attempt ${attempt + 1}: ${(e as Error).message ?? "connect failed"}, retrying`);
    ws.close();
    fox.kill();
    await pause(1000);
    return null;
  }
}

let ok = false;
for (let attempt = 0; attempt < 5; attempt++) {
  const b = await connect(attempt);
  if (!b) continue;
  const context = (await b.call("browsingContext.getTree")).result.contexts[0].context;
  await b.call("browsingContext.setViewport", { context, viewport: { width, height } });
  const q = mode === "menu" ? "" : mode === "cover" ? `?cover&w=${width}&h=${height}` : mode === "audio" ? "?audiotest" : `?bot=${mode}&auto=${songId}&freeze=${freeze}${process.env.SAMPLES ? "&samples" : ""}${process.env.HEAR ? "&hear" : ""}${process.env.SAVEBEST ? "&savebest" : ""}`;
  void b.call("browsingContext.navigate", { context, url: `http://127.0.0.1:${port}/${q}`, wait: "none" }).catch(() => {});
  if (mode === "menu" || mode === "cover") {
    await pause(3000);
    report = "{}";
  } else {
    const deadline = Date.now() + 180_000;
    while (!report && Date.now() < deadline) await pause(250);
  }
  await pause(900);
  const shot = await b.call("browsingContext.captureScreenshot", { context, origin: mode === "cover" ? "document" : "viewport" });
  writeFileSync(out, Buffer.from(shot.result.data, "base64"));
  b.ws.close();
  b.fox.kill();
  ok = true;
  break;
}
server.close();
console.log(`done in ${((Date.now() - started) / 1000).toFixed(1)} s`);
console.log("report:", report ?? "(none: the game never reported back)");
console.log(existsSync(out) ? `saved ${out}` : "no screenshot");
let pass = ok && !!report;
if (pass && mode === "perfect" && freeze === "-1") pass = JSON.parse(report!).grade === "Fine";
if (pass && mode === "audio") pass = JSON.parse(report!).ok === true;
process.exit(pass ? 0 : 1);
