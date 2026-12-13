// node scripts/shots.mjs <outDir> [after|docs|quick]: shoots the built game (dist/) in headless, muted Chromium.
// Runs on a fake clock (the bot plays on the page clock), so a whole song takes seconds.
import { serve, launch } from "./shots-lib.mjs";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
const [out = "shots", set = "after"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const s = await serve("dist");
const b = await launch();
const VP = { 390: { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }, 1440: { width: 1440, height: 900, deviceScaleFactor: 1 } };
async function page(w, reduced = false, h) {
  const vp = { ...VP[w] }; if (h) vp.height = h;
  const ctx = await b.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.isMobile, hasTouch: vp.hasTouch, deviceScaleFactor: 1, reducedMotion: reduced ? "reduce" : "no-preference" });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.log("pageerror:", e.message));
  return p;
}
const shot = async (p, name) => { await p.screenshot({ path: join(out, name + ".png") }); console.log(name); };
async function menu(w, reduced, name, prep) {
  const p = await page(w, reduced);
  if (prep) await p.addInitScript(prep);
  await p.goto(s.base); await p.waitForTimeout(1800);
  await shot(p, name); return p;
}
// Plays a song with the bot on a fake clock up to `stopAt` seconds (or to the end) and shoots.
async function playTo(w, reduced, song, mode, stopAt, name, extra = "") {
  const p = await page(w, reduced);
  await p.clock.install();
  await p.goto(s.base + `?bot=${mode}&auto=${song}${extra}`);
  await p.clock.runFor(200);
  await p.waitForTimeout(500); await p.clock.runFor(600); // let start() past its 400 ms audio wait
  const step = 1000; let t = 0; const limit = stopAt ?? 200;
  while (t < limit * 1000) {
    const dt = Math.min(step, limit * 1000 - t);
    await p.clock.runFor(dt); t += dt;
    if (stopAt == null && await p.evaluate(() => document.body.dataset.screen === "result")) break;
  }
  if (stopAt == null) { await p.clock.runFor(800); await p.waitForTimeout(1200); }
  await shot(p, name); return p;
}
const close = (p) => p.context().close();
const after = set === "after", docs = set === "docs", quick = set === "quick";
if (after || quick) {
  for (const w of [390, 1440]) for (const r of [false, true]) {
    const sfx = r ? "-reduced" : "";
    await close(await menu(w, r, `title-${w}${sfx}`));
    if (quick && r) continue;
    await close(await playTo(w, r, "cochineal", "perfect", 26.03, `play-${w}${sfx}`));
    const p = await playTo(w, r, "linen", "perfect", null, `end-${w}${sfx}`); await close(p);
  }
  for (const w of [390, 1440]) { const p = await menu(w, false, `help-${w}`); await p.click("#help-open"); await p.waitForTimeout(500); await shot(p, `help-${w}`); await close(p); }
  // Mid-throw: stop just after a pick.
  { const p = await playTo(1440, false, "madder", "perfect", 18.0, "tmp-throw");
    // Step a frame at a time until a shuttle is crossing the fell (its wood colour on the cloth's top row).
    for (let k = 0; k < 60; k++) {
      await p.clock.runFor(17);
      const found = await p.evaluate(() => { const c = document.getElementById("loom"); const g = c.getContext("2d"); const H = c.height, fy = Math.round(H * 0.56);
        const d = g.getImageData(0, fy + 10, c.width, 14).data; let n = 0;
        for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 138) < 8 && Math.abs(d[i + 1] - 90) < 8 && Math.abs(d[i + 2] - 48) < 8) n++;
        return n; });
      if (found > 40) break;
    }
    await shot(p, "shuttle-throw-frame"); await close(p); }
}
if (docs) {
  for (const w of [390, 1440]) {
    await close(await menu(w, false, `shot-menu-${w}`));
    await close(await playTo(w, false, "cochineal", "perfect", 26.03, `shot-play-${w}`));
    await close(await playTo(w, false, "linen", "perfect", null, `shot-result-${w}`));
  }
  await close(await playTo(1440, false, "walnut", "perfect", 30.02, "shot-play-walnut"));
  await close(await playTo(1440, false, "cochineal", "sloppy", null, "shot-result-sloppy"));
  // Your best cloth on the menu: a sloppy Linen saved as the best.
  { const p = await playTo(1440, false, "linen", "sloppy", null, "tmp-sloppy", "&savebest"); await p.clock.runFor(500); await shot(p, "shot-menu-yours"); await close(p); }
  { const p = await page(1440, false, 1000); await p.setViewportSize({ width: 1500, height: 1000 }); await p.goto(s.base + "?cover&w=1500&h=1000"); await p.waitForTimeout(1500); await shot(p, "cover"); await close(p); }
  { const p = await page(1440, false); await p.setViewportSize({ width: 1200, height: 630 }); await p.goto(s.base + "?cover&w=1200&h=630"); await p.waitForTimeout(1500); await shot(p, "social"); await close(p); }
}
await b.close(); s.close();
