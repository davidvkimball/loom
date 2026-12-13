import { SONGS, buildChart, pitchFor, chordForBar, songBeats, secondsPerBeat, BEATS_PER_BAR, type Song, type Note } from "../lib/songs.ts";
import { judge, matchTap, tally, timingLine, GRADE_NOTES, GOOD, PERFECT, type Pick, type Mark } from "../lib/judge.ts";
import { drawCloth, COLS, type Row } from "../lib/cloth.ts";
import { Synth, selfTest, type Bus } from "../lib/audio.ts";
import { renderCover } from "./cover.ts";
import { playable } from "../lib/clock.ts";
// Motion (motion.dev, MIT): the 2.5 KB WAAPI animate, for the menu weave-in and the result reveal.
import { animate } from "motion/mini";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
const bot = params.get("bot"); // "perfect" | "sloppy" | null
const freezeBar = Number(params.get("freeze") ?? "-1");

const KEYS = ["d", "f", "j", "k"];
// Match physical keys, so D F J K work on any keyboard layout.
const CODES = ["KeyD", "KeyF", "KeyJ", "KeyK"];
const held = [false, false, false, false];
const pointerLane = new Map<number, number>();
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const LEAD = 1.7; // seconds a shuttle takes to fall to the fell
const AIM = 18; // the landing slots sit this far above the fell
const THROW = 0.16; // seconds the shuttle takes to cross the warp after a hit

const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } },
};

interface Live extends Note { time: number; done: boolean; pick?: Pick }

interface Run {
  song: Song;
  notes: Live[];
  t0: number;
  spb: number;
  end: number;
  stray: number;
  scheduledBeat: number;
  flashes: { lane: number; at: number; mark: Mark | "stray" }[];
  finished: boolean;
  audioOffset: number;
  frozen: boolean;
  bus: Bus | null;
  streak: number;
  recent: number[];
  lastHit: number;
  joined: { at: number; text: string } | null;
  throws: { at: number; dir: number; weft: string }[];
}

let synth: Synth | null = null;
let run: Run | null = null;
let perfBase = performance.now();
let useAudioClock = false;
// The bot plays without the player's offset, so its runs are comparable.
let calibMs = bot ? 0 : Number(store.get("loom:calib") ?? "0") || 0;
let startToken = 0;
let samplesLoaded: string[] = [];

const latency = (s: Synth) => s.ctx.outputLatency || s.ctx.baseLatency || 0;

/** Game time: on the audio clock, the moment of music the player hears right now. */
function now(): number {
  if (useAudioClock && synth) return heard(synth);
  return (performance.now() - perfBase) / 1000;
}

/** The context time of the sound reaching the speakers right now. */
function heard(s: Synth): number {
  const ts = s.ctx.getOutputTimestamp?.();
  if (ts && ts.contextTime != null && ts.performanceTime) {
    return ts.contextTime + (performance.now() - ts.performanceTime) / 1000;
  }
  return s.ctx.currentTime - latency(s);
}
/** What the player sees: game time shifted by the offset slider. */
const vnow = () => now() - calibMs / 1000;
const audioAt = (t: number) => t + (run?.audioOffset ?? 0);

// ---------- screens ----------

const screens = { menu: $("menu"), play: $("play"), result: $("result") };
function show(name: keyof typeof screens) {
  for (const [k, el] of Object.entries(screens)) el.hidden = k !== name;
  document.body.dataset.screen = name;
}

// ---------- menu ----------

function perfectRows(song: Song, max = 999): Row[] {
  return buildChart(song).slice(0, max).map((n) => ({ lane: n.lane, mark: "perfect" as Mark, weft: song.wefts[n.section] }));
}

const MARK_CODE: Record<Mark, string> = { perfect: "p", early: "e", late: "l", miss: "m" };
const CODE_MARK: Record<string, Mark> = { p: "perfect", e: "early", l: "late", m: "miss" };

/** Your best cloth for a song, stored as lane digit + mark letter per pick. */
function savedCloth(song: Song): Row[] | null {
  const raw = store.get(`loom:cloth:${song.id}`);
  if (!raw || !/^([0-3][pelm])+$/.test(raw)) return null;
  const notes = buildChart(song);
  const rows: Row[] = [];
  for (let k = 0; k < raw.length; k += 2) {
    const n = notes[k / 2];
    rows.push({ lane: Number(raw[k]), mark: CODE_MARK[raw[k + 1]], weft: song.wefts[n?.section ?? 0] });
  }
  return rows;
}

function bestFor(id: string): { score: number; grade: string } | null {
  const raw = store.get(`loom:best:${id}`);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function renderMenu() {
  const list = $("songs");
  list.innerHTML = "";
  for (const song of SONGS) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.className = "bolt-band";
    btn.type = "button";
    btn.dataset.song = song.id;
    const best = bestFor(song.id);
    btn.innerHTML = `
      <canvas aria-hidden="true"></canvas>
      <span class="bolt-tag">
        <span class="song-title">${song.title}</span>
        <span class="song-meta">${song.bpm} bpm</span>
        <span class="song-best">${best ? `${best.grade} ${best.score}` : ""}</span>
      </span>`;
    if (!best) btn.querySelector(".song-best")!.remove();
    btn.setAttribute("aria-label", `${song.title}, ${song.bpm} beats per minute, ${song.level}. ${best ? `Best ${best.grade}, ${best.score}.` : "Not woven yet."}`);
    btn.addEventListener("click", () => start(song));
    li.append(btn);
    list.append(li);
  }
  requestAnimationFrame(() => {
    paintBands();
    if (!wovenIn) { wovenIn = true; weaveIn(); }
  });
}

const EASE = [0.16, 1, 0.3, 1] as const;
let wovenIn = false;

/** First load: each band is thrown across the warp like a weft pick, alternating sides. */
function weaveIn() {
  const cloths = [...document.querySelectorAll<HTMLCanvasElement>(".bolt-band canvas")];
  const tags = [...document.querySelectorAll<HTMLElement>(".bolt-tag")];
  if (reducedMotion.matches) {
    animate([...cloths, ...tags], { opacity: [0, 1] }, { duration: 0.12, ease: "linear" });
    return;
  }
  cloths.forEach((cv, k) => {
    animate(cv, { clipPath: [k % 2 ? "inset(0 0 0 100%)" : "inset(0 100% 0 0)", "inset(0 0% 0 0%)"] }, { duration: 0.42, delay: 0.06 + k * 0.07, ease: EASE });
  });
  tags.forEach((el, k) => {
    animate(el, { opacity: [0, 1], transform: ["translateY(6px)", "translateY(0px)"] }, { duration: 0.26, delay: 0.3 + k * 0.07, ease: EASE });
  });
}

/** The finished cloth comes off the beam top first, then the reading of it settles in. */
function revealResult() {
  const cloth = $("res-cloth");
  const items = [...document.querySelectorAll<HTMLElement>(".res-card > *")];
  if (reducedMotion.matches) {
    animate([cloth, ...items], { opacity: [0, 1] }, { duration: 0.12, ease: "linear" });
    return;
  }
  animate(cloth, { clipPath: ["inset(0 0 100% 0)", "inset(0 0 0% 0)"] }, { duration: 0.6, ease: EASE });
  items.forEach((el, k) => {
    animate(el, { opacity: [0, 1], transform: ["translateY(8px)", "translateY(0px)"] }, { duration: 0.3, delay: 0.12 + k * 0.05, ease: EASE });
  });
}

/** Each song band is its own cloth, woven across the whole warp: your best if you have one. */
function paintBands() {
  document.querySelectorAll<HTMLButtonElement>(".bolt-band").forEach((btn) => {
    const song = SONGS.find((s) => s.id === btn.dataset.song)!;
    const cv = btn.querySelector("canvas")!;
    const cell = 4;
    const cols = Math.ceil(btn.clientWidth / cell);
    const rows = Math.ceil(btn.clientHeight / cell);
    cv.width = cols * cell;
    cv.height = rows * cell;
    const all = savedCloth(song) ?? perfectRows(song);
    // Start a few rows into the middle section so each band shows its main colour.
    const from = Math.floor(all.length / 3);
    const pick: Row[] = [];
    for (let k = 0; k < rows; k++) pick.push(all[(from + k) % all.length]);
    drawCloth(cv.getContext("2d")!, pick, { x: 0, y: 0, cell, cols, warp: song.warp });
  });
}
window.addEventListener("resize", () => { if (document.body.dataset.screen === "menu") paintBands(); });

// ---------- canvas ----------

const canvas = $<HTMLCanvasElement>("loom");
const g = canvas.getContext("2d")!;
const bolt = $<HTMLCanvasElement>("bolt");
const hudStreak = $("hud-streak");
const bg = bolt.getContext("2d")!;
let W = 0, H = 0, dpr = 1;

function resize() {
  dpr = Math.min(2, window.devicePixelRatio || 1);
  const r = canvas.getBoundingClientRect();
  W = r.width; H = r.height;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  const br = bolt.getBoundingClientRect();
  bolt.width = Math.max(1, Math.round(br.width * dpr));
  bolt.height = Math.max(1, Math.round(br.height * dpr));
  // On a phone the HUD's edges line up with the cloth's edges.
  const hud = document.querySelector<HTMLElement>(".hud");
  if (hud) {
    if (window.innerWidth < 1100) hud.style.setProperty("--hud-x", `${layout().x0}px`);
    else hud.style.removeProperty("--hud-x");
  }
}
window.addEventListener("resize", () => { if (run) resize(); });

function layout() {
  // Tall screens (1440p and up) get a wider loom, so it fills the window instead of a
  // narrow strip down the middle.
  const maxW = H >= 1100 ? Math.min(820, Math.round(H * 0.6)) : 560;
  const cell = Math.max(4, Math.floor(Math.min(W - 24, maxW) / COLS));
  const clothW = cell * COLS;
  const x0 = Math.round((W - clothW) / 2);
  // On wide screens the beater sits higher, so more of the cloth shows while you play.
  const fellY = Math.round(H * (window.innerWidth >= 1100 && H >= 560 ? 0.56 : 0.66));
  const laneW = clothW / 4;
  return { cell, clothW, x0, fellY, laneW };
}

function laneAt(clientX: number): number {
  const r = canvas.getBoundingClientRect();
  const { x0, laneW } = layout();
  const lane = Math.floor((clientX - r.left - x0) / laneW);
  return lane >= 0 && lane <= 3 ? lane : -1;
}

function rowsOf(r: Run): Row[] {
  const rows: Row[] = [];
  for (const n of r.notes) if (n.done && n.pick) rows.push({ lane: n.lane, mark: n.pick.mark, weft: r.song.wefts[n.section] });
  return rows;
}

const FACE = '"Anybody", ui-sans-serif, sans-serif';
const C = { flax: "#dccfae", flaxHi: "#f1e7cf", walnut: "#4a2c1a", walnutDeep: "#2a170d", weld: "#d4a32c", madder: "#a33a2b", ink: "#24140b" };

/** A boat shuttle, pointed at both ends, with its bobbin of weft showing. */
function shuttle(x: number, y: number, w: number, weft: string, alpha: number) {
  const h = Math.max(10, w * 0.22);
  g.globalAlpha = alpha;
  g.fillStyle = "#8a5a30";
  g.beginPath();
  g.moveTo(x - w / 2, y);
  g.quadraticCurveTo(x - w * 0.3, y - h / 2, x, y - h / 2);
  g.quadraticCurveTo(x + w * 0.3, y - h / 2, x + w / 2, y);
  g.quadraticCurveTo(x + w * 0.3, y + h / 2, x, y + h / 2);
  g.quadraticCurveTo(x - w * 0.3, y + h / 2, x - w / 2, y);
  g.fill();
  g.fillStyle = "#c08a50";
  g.fillRect(x - w * 0.32, y - h * 0.18, w * 0.64, h * 0.12);
  g.fillStyle = C.walnutDeep;
  g.fillRect(x - w * 0.21, y - h * 0.3, w * 0.42, h * 0.6);
  g.fillStyle = weft;
  g.fillRect(x - w * 0.18, y - h * 0.22, w * 0.36, h * 0.44);
  g.globalAlpha = 1;
}

function slot(x: number, y: number, w: number, h: number, on: boolean) {
  g.beginPath();
  g.moveTo(x - w / 2, y);
  g.quadraticCurveTo(x - w * 0.3, y - h / 2, x, y - h / 2);
  g.quadraticCurveTo(x + w * 0.3, y - h / 2, x + w / 2, y);
  g.quadraticCurveTo(x + w * 0.3, y + h / 2, x, y + h / 2);
  g.quadraticCurveTo(x - w * 0.3, y + h / 2, x - w / 2, y);
  g.fillStyle = on ? C.weld : "rgba(42,23,13,0.82)";
  g.fill();
  g.strokeStyle = on ? C.weld : C.flax;
  g.lineWidth = 2;
  g.stroke();
}

/** The last eight picks as ticks either side of the beat: early left, late right. */
function meter(r: Run, cx: number, y: number, w: number) {
  g.fillStyle = "rgba(42,23,13,0.88)";
  g.fillRect(cx - w / 2 - 10, y - 11, w + 20, 22);
  g.fillStyle = "rgba(220,207,174,0.35)";
  g.fillRect(cx - w / 2, y - 1, w, 2);
  g.fillStyle = C.flaxHi;
  g.fillRect(cx - 1, y - 7, 2, 14);
  r.recent.forEach((off, k) => {
    const x = cx + Math.max(-1, Math.min(1, off / GOOD)) * (w / 2);
    g.globalAlpha = 0.25 + 0.75 * ((k + 1) / r.recent.length);
    g.fillStyle = Math.abs(off) <= PERFECT ? C.weld : "#e0785f";
    g.fillRect(x - 1.5, y - 6, 3, 12);
  });
  g.globalAlpha = 1;
}

function draw() {
  const r = run!;
  // The offset slider moves what you see as well as what is judged.
  const t = vnow();
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const { cell, clothW, x0, fellY, laneW } = layout();
  const speed = (fellY - 24) / LEAD;
  const beat = (t - r.t0) / r.spb;
  const calm = reducedMotion.matches;

  // The open shed: dark between taut warp threads.
  g.fillStyle = C.walnutDeep;
  g.fillRect(x0, 0, clothW, fellY);
  g.fillStyle = "rgba(255,240,210,0.035)";
  for (let l = 1; l < 4; l += 2) g.fillRect(x0 + l * laneW, 0, laneW, fellY);

  // Warp threads: a shadow, the thread, a highlight.
  for (let x = 0; x < COLS; x++) {
    const px = x0 + x * cell + cell / 2;
    g.strokeStyle = "rgba(0,0,0,0.5)";
    g.lineWidth = Math.max(1.5, cell * 0.5);
    g.beginPath(); g.moveTo(px, 0); g.lineTo(px, fellY); g.stroke();
    g.strokeStyle = r.song.warp;
    g.globalAlpha = 0.78;
    g.lineWidth = Math.max(1, cell * 0.3);
    g.beginPath(); g.moveTo(px, 0); g.lineTo(px, fellY); g.stroke();
    g.globalAlpha = 1;
  }

  // Beat lines that drift down with the music.
  g.strokeStyle = "rgba(241,231,207,0.16)";
  g.lineWidth = 1;
  for (let b = Math.ceil(beat); b < beat + LEAD / r.spb + 1; b++) {
    const y = fellY - AIM - (r.t0 + b * r.spb - t) * speed;
    if (y < 0 || y > fellY - AIM) continue;
    g.globalAlpha = b % BEATS_PER_BAR === 0 ? 1 : 0.4;
    g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + clothW, y); g.stroke();
  }
  g.globalAlpha = 1;

  // Lane dividers: a doubled warp thread.
  g.fillStyle = "rgba(220,207,174,0.3)";
  for (let l = 1; l < 4; l++) g.fillRect(Math.round(x0 + l * laneW) - 1, 0, 2, fellY);

  // Lane flashes: a hit lights its lane in the weft colour, a miss in madder.
  const weftNow = r.song.wefts[r.notes.find((n) => !n.done)?.section ?? r.song.wefts.length - 1];
  for (const f of r.flashes) {
    const age = t - f.at;
    if (age > 0.3) continue;
    const a = 1 - age / 0.3;
    if (f.mark === "miss" || f.mark === "stray") {
      g.fillStyle = `rgba(200,70,50,${0.28 * a})`;
      g.fillRect(x0 + f.lane * laneW, 0, laneW, fellY);
      continue;
    }
    g.globalAlpha = (f.mark === "perfect" ? 0.45 : 0.22) * a;
    g.fillStyle = weftNow;
    g.fillRect(x0 + f.lane * laneW, 0, laneW, fellY);
    g.globalAlpha = 1;
  }

  // The beater strikes on every pick and springs back.
  const strike = Math.max(0, 1 - (t - r.lastHit) / 0.12);
  const by = fellY - 4 - (calm ? 0 : strike * 7);
  const pulse = Math.max(0, 1 - (((beat % 1) + 1) % 1) * 4);
  g.fillStyle = "#6b4228";
  g.fillRect(x0 - 14, by, clothW + 28, 12);
  g.fillStyle = `rgba(255,226,170,${0.2 * pulse + 0.4 * strike})`;
  g.fillRect(x0 - 14, by, clothW + 28, 12);

  // Landing slots: a hollow shuttle per lane, filled while held. Shuttles draw over them.
  const sw = laneW * 0.78, sh = Math.max(10, sw * 0.22);
  g.font = `700 ${Math.max(12, Math.min(15, laneW * 0.13))}px ${FACE}`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (let l = 0; l < 4; l++) {
    const cx = x0 + (l + 0.5) * laneW;
    slot(cx, fellY - AIM, sw, sh, held[l]);
    g.fillStyle = held[l] ? C.ink : C.flaxHi;
    g.fillText(KEYS[l].toUpperCase(), cx, fellY - AIM + 1);
  }

  // Shuttles ride down their warp threads to the slots.
  for (const n of r.notes) {
    if (n.done) continue;
    const dt = n.time - t;
    if (dt > LEAD + 0.2) break;
    const y = fellY - AIM - dt * speed;
    const cx = x0 + (n.lane + 0.5) * laneW;
    shuttle(cx, y, sw, r.song.wefts[n.section], dt < -0.02 ? Math.max(0, 1 + dt * 8) : 1);
  }

  // Cloth below the fell: newest pick on top, sliding in from the beater.
  const rows = rowsOf(r);
  const maxRows = Math.ceil((H - fellY) / cell) + 1;
  const throwing = !calm && r.throws.length > 0 && t - r.throws[r.throws.length - 1].at < THROW;
  const slide = calm ? 0 : Math.max(0, 1 - (t - r.lastHit - THROW) / 0.08);
  g.save();
  g.beginPath();
  g.rect(x0, fellY + 8, clothW, H - fellY);
  g.clip();
  // While the newest shuttle is still crossing, its row is drawn by the throw below instead.
  const shown = throwing ? rows.slice(0, -1) : rows;
  drawCloth(g, shown, { x: x0, y: fellY + 8 - (throwing ? 0 : slide * cell), cell, warp: r.song.warp, newestFirst: true, max: maxRows });
  g.restore();

  // The signature move: each hit throws the shuttle across the warp and lays a weft row.
  if (throwing) {
    const th = r.throws[r.throws.length - 1];
    const p = Math.min(1, (t - th.at) / THROW);
    const e = 1 - Math.pow(1 - p, 3);
    const left = x0 - 20, right = x0 + clothW + 20;
    const sx = th.dir > 0 ? left + (right - left) * e : right - (right - left) * e;
    const y = fellY + 8 + cell / 2;
    g.fillStyle = th.weft;
    const a = th.dir > 0 ? x0 : sx, b = th.dir > 0 ? sx : x0 + clothW;
    g.fillRect(Math.max(x0, Math.min(a, b)), y - cell * 0.35, Math.max(0, Math.min(x0 + clothW, Math.max(a, b)) - Math.max(x0, Math.min(a, b))), cell * 0.7);
    shuttle(sx, y, Math.min(110, laneW * 0.7), th.weft, 1);
  }

  // Fade the bottom of the cloth into the dimmed warp.
  g.save();
  g.globalCompositeOperation = "destination-out";
  const grad = g.createLinearGradient(0, H - 70, 0, H);
  grad.addColorStop(0, "rgba(0,0,0,0)");
  grad.addColorStop(1, "rgba(0,0,0,1)");
  g.fillStyle = grad;
  g.fillRect(x0 - 2, H - 70, clothW + 4, 70);
  g.restore();

  if (r.joined && t - r.joined.at < 1.4) {
    g.globalAlpha = Math.min(1, 1.4 - (t - r.joined.at));
    g.font = `800 ${Math.max(16, Math.min(22, laneW * 0.18))}px ${FACE}`;
    const jw = g.measureText(r.joined.text).width + 28;
    g.fillStyle = C.weld;
    g.fillRect(x0 + clothW / 2 - jw / 2, fellY * 0.32 - 18, jw, 36);
    g.fillStyle = C.ink;
    g.fillText(r.joined.text, x0 + clothW / 2, fellY * 0.32 + 1);
    g.globalAlpha = 1;
  }

  // Timing meter at the top of the warp; the run count sits in the HUD.
  meter(r, x0 + clothW / 2, 24, Math.min(180, clothW * 0.45));
  const streakText = r.streak >= 4 ? `${r.streak}` : "";
  if (hudStreak.textContent !== streakText) hudStreak.textContent = streakText;

  // Count-in.
  if (beat < 0 && beat > -BEATS_PER_BAR) {
    g.font = `900 88px ${FACE}`;
    g.fillStyle = "rgba(0,0,0,0.45)";
    g.fillText(String(Math.ceil(-beat)), W / 2 + 3, fellY * 0.45 + 4);
    g.fillStyle = C.flaxHi;
    g.fillText(String(Math.ceil(-beat)), W / 2, fellY * 0.45);
  }

  drawBolt(r, rows);
}

function drawBolt(r: Run, rows: Row[]) {
  if (!bolt.offsetParent) return;
  const bw = bolt.width / dpr, bh = bolt.height / dpr;
  bg.setTransform(dpr, 0, 0, dpr, 0, 0);
  bg.clearRect(0, 0, bw, bh);
  // Fill the panel's width; once the bolt is taller than the panel, show its newest part.
  const cell = Math.max(2, Math.floor(bw / COLS));
  const fit = Math.floor((bh - 2) / cell);
  const x = Math.round((bw - cell * COLS) / 2);
  bg.strokeStyle = "rgba(220,207,174,0.3)";
  bg.setLineDash([3, 3]);
  bg.strokeRect(x - 0.5, 0.5, cell * COLS + 1, Math.min(r.notes.length, fit) * cell);
  bg.setLineDash([]);
  drawCloth(bg, rows.slice(Math.max(0, rows.length - fit)), { x, y: 1, cell, warp: r.song.warp });
}

// ---------- audio scheduling ----------

function schedule(r: Run) {
  if (!synth) return;
  const running = synth.ctx.state === "running";
  // If audio woke up late on the fallback clock, line it up with the visuals now.
  if (!useAudioClock && running && !audioSynced) {
    r.audioOffset = synth.ctx.currentTime - now() - latency(synth);
    audioSynced = true;
  }
  // Look ahead on the audio clock itself, which runs ahead of heard time by the output latency.
  const horizon = synth.ctx.currentTime + 0.25;
  const total = songBeats(r.song);
  while (r.scheduledBeat <= total) {
    const b = r.scheduledBeat;
    const t = r.t0 + b * r.spb;
    if (audioAt(t) > horizon) break;
    const at = audioAt(t);
    r.scheduledBeat++;
    // Skip beats that are already past (a hidden tab, a long hitch, audio waking up late)
    // instead of bursting them. Web Audio throws on a negative time.
    if (!playable(at, synth.ctx.currentTime, running)) continue;
    if (b < 0) {
      synth.beater(at, b === -BEATS_PER_BAR ? 0.45 : 0.3);
      synth.shuttle(at, 0.08);
    } else if (b === total) {
      const chord = chordForBar(r.song, 0);
      synth.pad(chord.map((c) => r.song.root + c), at, 2.6);
      synth.bass(r.song.root - 12, at, 2.4);
      synth.beater(at, 0.6);
    } else {
      const bar = Math.floor(b / BEATS_PER_BAR);
      const inBar = b % BEATS_PER_BAR;
      const chord = chordForBar(r.song, bar);
      if (inBar === 0) {
        synth.pad(chord.map((c) => r.song.root + c), at, r.spb * BEATS_PER_BAR);
        synth.bass(r.song.root + chord[0] - 12, at, r.spb * 2);
      }
      if (inBar === 2) synth.bass(r.song.root + chord[0] - 12 + (bar % 2 ? 7 : 0), at, r.spb * 2);
      if (inBar === 0 || inBar === 2) synth.beater(at, 0.5);
      synth.shuttle(at, inBar % 2 ? 0.05 : 0.07);
      if (r.streak >= 8) {
        synth.shuttle(audioAt(t + r.spb / 2), 0.06);
        // The bass answers on the off-beats an octave above the note it is holding.
        const held = r.song.root + chord[0] - 12 + (inBar >= 2 && bar % 2 ? 7 : 0);
        synth.bass(held + 12, audioAt(t + r.spb / 2), r.spb / 2, 0.6);
      }
      if (r.streak >= 16 && inBar === 3) synth.beater(audioAt(t + r.spb / 2), 0.28);
    }
  }
}

// ---------- play ----------

let audioSynced = false;

async function start(song: Song) {
  const token = ++startToken;
  stopReplay();
  stopRun();
  releaseAll();
  if (!synth) {
    try { synth = new Synth(); } catch { synth = null; }
    // Optional recorded sounds; loads in the background, the synth plays until they arrive.
    if (synth && (!bot || params.has("samples"))) void synth.loadSamples().then((l) => { samplesLoaded = l; });
  }
  // Some browsers never settle resume() without a click, so wait at most 400 ms.
  try { await Promise.race([synth?.resume(), new Promise((r) => setTimeout(r, 400))]); } catch { /* audio blocked */ }
  if (token !== startToken) return; // started again or left while waiting
  audioSynced = false;
  useAudioClock = (!bot || params.has("clock")) && !!synth && synth.ctx.state === "running";
  perfBase = performance.now();
  const spb = secondsPerBeat(song);
  const t0 = now() + 0.5 + BEATS_PER_BAR * spb;
  const notes: Live[] = buildChart(song).map((n) => ({ ...n, time: t0 + n.beat * spb, done: false }));
  run = {
    song, notes, t0, spb,
    end: t0 + songBeats(song) * spb + 1.2,
    stray: 0,
    scheduledBeat: -BEATS_PER_BAR,
    flashes: [],
    finished: false,
    audioOffset: 0,
    frozen: false,
    bus: synth ? synth.openBus() : null,
    streak: 0,
    recent: [],
    lastHit: -9,
    joined: null,
    throws: [],
  };
  if (useAudioClock) audioSynced = true;
  $("hud-title").textContent = song.title;
  show("play");
  resize();
  canvas.focus({ preventScroll: true });
  const r = run;
  requestAnimationFrame(() => frame(r));
}

/** Ends the current run: stops its loop and silences what it scheduled. */
function stopRun() {
  if (!run) return;
  run.finished = true;
  if (synth && run.bus) synth.closeBus(run.bus);
  run.bus = null;
}

function hit(lane: number, eventStamp?: number) {
  const r = run;
  if (!r || r.finished) return;
  const lag = eventStamp != null ? Math.max(0, (performance.now() - eventStamp) / 1000) : 0;
  const tap = now() - lag - calibMs / 1000;
  const k = matchTap(r.notes, lane, tap);
  if (k < 0) {
    // Taps in the count-in or after the last pick are free.
    const first = r.notes[0].time - GOOD, last = r.notes[r.notes.length - 1].time + GOOD;
    if (tap >= first && tap <= last) r.stray++;
    r.flashes.push({ lane, at: vnow(), mark: "stray" });
    synth?.knock(synth.ctx.currentTime);
    return;
  }
  const n = r.notes[k];
  const offset = tap - n.time;
  const mark = judge(offset)!;
  n.done = true;
  n.pick = { mark, offset };
  r.flashes.push({ lane, at: vnow(), mark });
  r.streak++;
  // The band opens up as your run grows, and drops back to bare on a miss.
  if (r.streak % 4 === 0) synth?.warmth(r.bus, r.streak / 24);
  r.lastHit = vnow();
  r.throws.push({ at: vnow(), dir: -(r.throws[r.throws.length - 1]?.dir ?? -1), weft: r.song.wefts[n.section] });
  if (r.throws.length > 8) r.throws.splice(0, r.throws.length - 8);
  r.recent.push(offset);
  if (r.recent.length > 8) r.recent.shift();
  synth?.pluck(n.midi, synth.ctx.currentTime, mark === "perfect");
  // From 16 in a row, a quiet third above joins every pick.
  if (r.streak >= 16 && synth) synth.pluck(pitchFor(r.song, n.bar, n.lane + 2), synth.ctx.currentTime + 0.01, false, 0.45);
  if (r.streak === 8 || r.streak === 16) {
    r.joined = { at: vnow(), text: r.streak === 8 ? "The band joins" : "Harmony joins" };
    // The run count settles in as each part of the band joins.
    animate(hudStreak, reducedMotion.matches ? { opacity: [0.4, 1] } : { opacity: [0.4, 1], transform: ["translateY(-6px)", "translateY(0px)"] }, { duration: 0.24, ease: EASE });
  }
}

function expire(r: Run) {
  const t = now() - calibMs / 1000;
  let snapped = false;
  for (const n of r.notes) {
    if (n.done) continue;
    if (n.time > t) break;
    if (t - n.time > GOOD) {
      n.done = true;
      n.pick = { mark: "miss", offset: 0 };
      r.flashes.push({ lane: n.lane, at: vnow(), mark: "miss" });
      if (r.streak > 0) synth?.warmth(r.bus, 0);
      r.streak = 0;
      // One snap per frame, so a hitch can't stack a burst of them.
      if (!snapped) synth?.snap(synth.ctx.currentTime);
      snapped = true;
    }
  }
  if (r.flashes.length > 40) r.flashes.splice(0, r.flashes.length - 40);
}

function botPlay(r: Run) {
  const t = now();
  for (const n of r.notes) {
    if (n.done) continue;
    if (n.time > t + 0.2) break;
    const seed = Math.sin(n.i * 12.9898 + r.song.bpm) * 43758.5453;
    const rnd = seed - Math.floor(seed);
    let off = (rnd - 0.5) * 0.03;
    if (bot === "sloppy") {
      if (rnd < 0.18) continue; // let it pass: a miss
      off = (rnd - 0.5) * 0.2;
    }
    if (t >= n.time + off) {
      hit(n.lane, performance.now() - (t - (n.time + off)) * 1000);
    }
  }
}

function frame(r: Run) {
  if (r !== run || r.finished) return;
  if (bot) botPlay(r);
  expire(r);
  // The band is a bonus: a sound that fails to schedule must never stop the loom.
  try { schedule(r); } catch { /* keep weaving without that beat */ }
  draw();
  const bar = Math.floor((now() - r.t0) / r.spb / BEATS_PER_BAR);
  if (freezeBar >= 0 && bar >= freezeBar && !r.frozen) {
    r.frozen = true;
    report({ frozen: bar });
    return;
  }
  if (now() >= r.end) { finish(r); return; }
  requestAnimationFrame(() => frame(r));
}

function report(data: unknown) {
  if (!bot) return;
  fetch("/__done", { method: "POST", body: JSON.stringify(data) }).catch(() => {});
}

// ---------- result ----------

function finish(r: Run) {
  r.finished = true;
  const picks = r.notes.map((n) => n.pick ?? { mark: "miss" as Mark, offset: 0 });
  const t = tally(picks, r.stray);
  const prev = bestFor(r.song.id);
  const isBest = !prev || t.score > prev.score;
  if (isBest && (!bot || params.has("savebest"))) {
    store.set(`loom:best:${r.song.id}`, JSON.stringify({ score: t.score, grade: t.grade }));
    store.set(`loom:cloth:${r.song.id}`, r.notes.map((n) => `${n.lane}${MARK_CODE[(n.pick ?? { mark: "miss" as Mark }).mark]}`).join(""));
  }

  $("res-song").textContent = r.song.title;
  $("res-grade").textContent = t.grade;
  $("res-note").textContent = GRADE_NOTES[t.grade];
  $("res-score").textContent = String(t.score);
  $("res-best").textContent = isBest && prev ? "new best" : prev ? `best ${prev.score}` : "";
  $("res-perfect").textContent = String(t.perfect);
  $("res-good").textContent = String(t.good);
  $("res-miss").textContent = String(t.miss);
  $("res-run").textContent = String(t.longest);
  $("res-timing").textContent = t.miss === t.total ? "No picks reached the cloth this time." : timingLine(t.meanOffsetMs, t.spreadMs);

  const rows = rowsOf(r);
  const cv = $<HTMLCanvasElement>("res-cloth");
  const cell = 5;
  cv.width = COLS * cell;
  cv.height = Math.max(1, rows.length * cell);
  const cx = cv.getContext("2d")!;
  drawCloth(cx, rows, { x: 0, y: 0, cell, warp: r.song.warp });
  lastBolt = { song: r.song, rows, grade: t.grade, score: t.score, notes: r.notes };
  setHear("idle");

  show("result");
  revealResult();
  $("res-grade").focus({ preventScroll: true });
  // Play the cloth back straight away: it is the point of the result screen.
  if (!bot && t.miss < t.total) {
    const token = replayToken;
    autoHear = window.setTimeout(() => { if (token === replayToken && document.body.dataset.screen === "result" && !replay) void hearCloth(); }, 2200);
  }
  const done = { song: r.song.id, ...t, samples: samplesLoaded, audio: synth ? synth.ctx.state : "none" };
  if (bot && params.has("savebest")) {
    // Headless check of the saved best: go back to the menu and read the first card.
    toMenu();
    report({ ...done, menu: document.querySelector(".song-best")?.textContent, saved: !!savedCloth(r.song) });
  } else if (bot && params.has("hear")) {
    // Headless check of the replay: start it and report whether it is running.
    hearCloth().then(() => report({ ...done, hear: replay ? "playing" : "none", head: !$("playhead").hidden }), (e) => report({ ...done, error: String(e) }));
  } else report(done);
}

let lastBolt: { song: Song; rows: Row[]; grade: string; score: number; notes: Live[] } | null = null;

// ---------- hear your cloth ----------

let replay: { bus: Bus; raf: number; base: number; spb: number; end: number } | null = null;
let replayToken = 0;

let autoHear = 0;

function setHear(state: "idle" | "on" | "blocked") {
  const btn = $("res-hear");
  btn.classList.toggle("on", state === "on");
  $("res-hear-label").textContent = state === "on" ? "Stop" : state === "blocked" ? "Sound blocked" : "Hear it";
  btn.setAttribute("aria-label", state === "on" ? "Stop playback" : "Hear the melody you wove");
}

function stopReplay() {
  clearTimeout(autoHear);
  replayToken++;
  if (!replay) return;
  cancelAnimationFrame(replay.raf);
  synth?.closeBus(replay.bus);
  replay = null;
  $("playhead").hidden = true;
  setHear("idle");
}

/** Plays back the melody you wove over the band: slips off-time, gaps silent. */
async function hearCloth() {
  if (replay) { stopReplay(); return; }
  if (!lastBolt) return;
  clearTimeout(autoHear);
  const token = ++replayToken;
  if (!synth) { try { synth = new Synth(); } catch { return; } }
  try { await Promise.race([synth.resume(), new Promise((r) => setTimeout(r, 400))]); } catch { /* audio blocked */ }
  // A second click, Esc, R or a new song while waiting cancels this one.
  if (token !== replayToken || document.body.dataset.screen !== "result") return;
  if (synth.ctx.state !== "running" && !bot) { setHear("blocked"); return; }
  const { song, notes } = lastBolt;
  const spb = secondsPerBeat(song);
  const bus = synth.openBus();
  synth.warmth(bus, 0.6);
  const base = synth.ctx.currentTime + 0.3;
  const total = songBeats(song);
  for (let b = 0; b <= total; b++) {
    const at = base + b * spb;
    const bar = Math.floor(b / BEATS_PER_BAR), inBar = b % BEATS_PER_BAR;
    const chord = chordForBar(song, b === total ? 0 : bar);
    if (b === total) { synth.pad(chord.map((c) => song.root + c), at, 2.6); synth.bass(song.root - 12, at, 2.4); synth.beater(at, 0.6); break; }
    if (inBar === 0) { synth.pad(chord.map((c) => song.root + c), at, spb * BEATS_PER_BAR); synth.bass(song.root + chord[0] - 12, at, spb * 2); }
    if (inBar === 2) synth.bass(song.root + chord[0] - 12 + (bar % 2 ? 7 : 0), at, spb * 2);
    if (inBar === 0 || inBar === 2) synth.beater(at, 0.45);
    synth.shuttle(at, 0.05);
  }
  for (const n of notes) {
    if (!n.pick || n.pick.mark === "miss") continue;
    synth.pluck(n.midi, Math.max(base, base + n.beat * spb + n.pick.offset), n.pick.mark === "perfect");
  }
  replay = { bus, raf: 0, base, spb, end: base + total * spb + 2.8 };
  setHear("on");
  const head = $("playhead");
  const wrap = $("res-cloth-wrap");
  const cv = $<HTMLCanvasElement>("res-cloth");
  head.hidden = false;
  const tick = () => {
    if (!replay || !synth) return;
    const beat = (heard(synth) - replay.base) / replay.spb;
    // Find the row being played: the last note at or before this beat.
    let k = -1;
    for (let i = 0; i < notes.length && notes[i].beat <= beat; i++) k = i;
    const rowH = cv.clientHeight / Math.max(1, notes.length);
    const y = cv.offsetTop + Math.max(0, k) * rowH;
    head.style.transform = `translateY(${y}px)`;
    head.style.height = `${Math.max(2, rowH)}px`;
    const margin = Math.min(40, wrap.clientHeight / 4);
    if (y < wrap.scrollTop + margin || y > wrap.scrollTop + wrap.clientHeight - margin) wrap.scrollTop = y - wrap.clientHeight / 2;
    // Let the closing chord ring out before the bus closes.
    if (heard(synth) > replay.end) { stopReplay(); return; }
    replay.raf = requestAnimationFrame(tick);
  };
  replay.raf = requestAnimationFrame(tick);
}

function saveCloth() {
  if (!lastBolt) return;
  const { song, rows, grade, score } = lastBolt;
  const cell = 10, pad = 40, label = 120;
  const date = new Date().toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  const caption = `${grade}, ${score}. Woven ${date} on Loom`;
  const cv = document.createElement("canvas");
  const probe = cv.getContext("2d")!;
  probe.font = `500 16px ${FACE}`;
  cv.width = Math.ceil(Math.max(COLS * cell, probe.measureText(caption).width) + pad * 2);
  cv.height = rows.length * cell + pad * 2 + label;
  const c = cv.getContext("2d")!;
  c.fillStyle = C.walnutDeep;
  c.fillRect(0, 0, cv.width, cv.height);
  drawCloth(c, rows, { x: Math.round((cv.width - COLS * cell) / 2), y: pad, cell, warp: song.warp });
  const ly = pad + rows.length * cell + 30;
  c.fillStyle = C.flaxHi;
  c.font = `800 30px ${FACE}`;
  c.fillText(`${song.title}`, pad, ly + 28);
  c.font = `500 16px ${FACE}`;
  c.fillStyle = C.flax;
  c.fillText(caption, pad, ly + 58);
  cv.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `loom-${song.id}-${score}.png`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }, "image/png");
}

function toMenu() {
  stopReplay();
  startToken++;
  stopRun();
  releaseAll();
  run = null;
  renderMenu();
  show("menu");
  (document.querySelector(".bolt-band") as HTMLElement | null)?.focus({ preventScroll: true });
}

// ---------- input ----------

window.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (help.open) return;
  if (document.body.dataset.screen === "play") {
    const lane = CODES.indexOf(e.code);
    if (lane >= 0) { e.preventDefault(); held[lane] = true; if (!e.repeat) hit(lane, e.timeStamp); return; }
    if (key === "escape") { e.preventDefault(); toMenu(); }
    return;
  }
  if (document.body.dataset.screen === "result") {
    if (key === "escape") { e.preventDefault(); toMenu(); }
    else if (e.code === "KeyR" && !e.repeat) { e.preventDefault(); if (lastBolt) start(lastBolt.song); }
  }
});

function releaseAll() { held.fill(false); pointerLane.clear(); }
window.addEventListener("keyup", (e) => {
  // macOS sends no keyup for a letter released while Cmd is down.
  if (e.key === "Meta") { releaseAll(); return; }
  const lane = CODES.indexOf(e.code);
  if (lane >= 0) held[lane] = false;
});
window.addEventListener("blur", releaseAll);
const release = (e: PointerEvent) => {
  const lane = pointerLane.get(e.pointerId);
  if (lane == null) return;
  pointerLane.delete(e.pointerId);
  held[lane] = [...pointerLane.values()].includes(lane);
};
canvas.addEventListener("pointerup", release);
canvas.addEventListener("pointercancel", release);
canvas.addEventListener("pointerleave", release);
canvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  const lane = laneAt(e.clientX);
  if (lane >= 0) { held[lane] = true; pointerLane.set(e.pointerId, lane); hit(lane, e.timeStamp); }
});
// rAF stops in a hidden tab while the music clock runs on, so leave the song.
document.addEventListener("visibilitychange", () => {
  if (document.hidden && run && !run.finished && !bot) toMenu();
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

$("quit").addEventListener("click", toMenu);
$("res-again").addEventListener("click", () => { if (lastBolt) start(lastBolt.song); });
$("res-menu").addEventListener("click", toMenu);
$("res-save").addEventListener("click", saveCloth);
$("res-hear").addEventListener("click", () => { void hearCloth(); });

const help = $<HTMLDialogElement>("help");
$("help-open").addEventListener("click", () => help.showModal());
$("help-close").addEventListener("click", () => help.close());
help.addEventListener("click", (e) => { if (e.target === help) help.close(); });

const calib = $<HTMLInputElement>("calib");
const calibOut = $("calib-out");
function showCalib() {
  calibOut.textContent = calibMs === 0 ? "0 ms" : `${calibMs > 0 ? "+" : ""}${calibMs} ms`;
}
calib.value = String(calibMs);
showCalib();
calib.addEventListener("input", () => {
  calibMs = Number(calib.value) || 0;
  store.set("loom:calib", String(calibMs));
  showCalib();
});

if (params.has("audiotest")) {
  selfTest().then((r) => fetch("/__done", { method: "POST", body: JSON.stringify(r) }), (e) => fetch("/__done", { method: "POST", body: JSON.stringify({ error: String(e) }) }));
}
if (params.has("cover")) renderCover();
else {
  renderMenu();
  show("menu");
  // Repaint once the face arrives, so canvas text uses it.
  document.fonts?.load(`800 20px ${FACE}`).then(() => { if (document.body.dataset.screen === "menu") paintBands(); }, () => {});
}

const auto = params.get("auto");
if (auto) {
  const song = SONGS.find((s) => s.id === auto);
  if (song) start(song);
}
