import { SONGS, buildChart, chordForBar, songBeats, secondsPerBeat, BEATS_PER_BAR, type Song, type Note } from "../lib/songs.ts";
import { judge, matchTap, tally, timingLine, GRADE_NOTES, GOOD, PERFECT, type Pick, type Mark } from "../lib/judge.ts";
import { drawCloth, COLS, type Row } from "../lib/cloth.ts";
import { Synth, selfTest, type Bus } from "../lib/audio.ts";
import { renderCover } from "./cover.ts";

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
  SONGS.forEach((song, k) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.className = "song";
    btn.type = "button";
    btn.dataset.song = song.id;
    const best = bestFor(song.id);
    const notes = buildChart(song).length;
    btn.innerHTML = `
      <canvas class="swatch" width="168" height="120" aria-hidden="true"></canvas>
      <span class="song-text">
        <span class="song-num">No. ${k + 1}</span>
        <span class="song-title">${song.title}</span>
        <span class="song-blurb">${song.blurb}</span>
        <span class="song-meta">${song.bpm} bpm · ${notes} picks · ${song.level}</span>
        <span class="song-best">${best ? `Best: ${best.grade}, ${best.score} · your cloth` : "Not woven yet"}</span>
      </span>`;
    btn.setAttribute("aria-label", `${song.title}, ${song.bpm} beats per minute, ${song.level}. ${best ? `Best ${best.grade}, ${best.score}.` : "Not woven yet."}`);
    btn.addEventListener("click", () => start(song));
    li.append(btn);
    list.append(li);
    const cv = btn.querySelector("canvas")!;
    const ctx = cv.getContext("2d")!;
    const mine = savedCloth(song);
    drawCloth(ctx, (mine ?? perfectRows(song)).slice(0, 30), { x: 0, y: 0, cell: 4, warp: song.warp });
  });
}

// ---------- canvas ----------

const canvas = $<HTMLCanvasElement>("loom");
const g = canvas.getContext("2d")!;
const bolt = $<HTMLCanvasElement>("bolt");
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
}
window.addEventListener("resize", () => { if (run) resize(); });

function layout() {
  const cell = Math.max(4, Math.floor(Math.min(W - 24, 560) / COLS));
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

function shuttle(x: number, y: number, w: number, weft: string, alpha: number) {
  const h = Math.max(10, w * 0.2);
  g.globalAlpha = alpha;
  g.fillStyle = "#7a4e2a";
  g.beginPath();
  g.moveTo(x - w / 2, y);
  g.quadraticCurveTo(x - w * 0.3, y - h / 2, x, y - h / 2);
  g.quadraticCurveTo(x + w * 0.3, y - h / 2, x + w / 2, y);
  g.quadraticCurveTo(x + w * 0.3, y + h / 2, x, y + h / 2);
  g.quadraticCurveTo(x - w * 0.3, y + h / 2, x - w / 2, y);
  g.fill();
  g.fillStyle = "#a8743f";
  g.fillRect(x - w * 0.32, y - h * 0.12, w * 0.64, h * 0.12);
  g.fillStyle = "#2b1d12";
  g.fillRect(x - w * 0.2, y - h * 0.28, w * 0.4, h * 0.56);
  g.fillStyle = weft;
  g.fillRect(x - w * 0.17, y - h * 0.22, w * 0.34, h * 0.44);
  g.globalAlpha = 1;
}

function slot(x: number, y: number, w: number, h: number, on: boolean) {
  g.beginPath();
  g.moveTo(x - w / 2, y);
  g.quadraticCurveTo(x - w * 0.3, y - h / 2, x, y - h / 2);
  g.quadraticCurveTo(x + w * 0.3, y - h / 2, x + w / 2, y);
  g.quadraticCurveTo(x + w * 0.3, y + h / 2, x, y + h / 2);
  g.quadraticCurveTo(x - w * 0.3, y + h / 2, x - w / 2, y);
  g.fillStyle = on ? "#5a3a1e" : "rgba(251,247,238,0.85)";
  g.fill();
  g.strokeStyle = "#5a3a1e";
  g.lineWidth = 2;
  g.stroke();
}

/** The last eight picks as ticks either side of the beat: early left, late right. */
function meter(r: Run, cx: number, y: number, w: number) {
  g.fillStyle = "rgba(251,247,238,0.85)";
  g.fillRect(cx - w / 2 - 8, y - 12, w + 16, 24);
  g.fillStyle = "rgba(90,58,30,0.35)";
  g.fillRect(cx - w / 2, y - 1, w, 2);
  g.fillStyle = "#5a3a1e";
  g.fillRect(cx - 1, y - 8, 2, 16);
  r.recent.forEach((off, k) => {
    const x = cx + Math.max(-1, Math.min(1, off / GOOD)) * (w / 2);
    g.globalAlpha = 0.25 + 0.75 * ((k + 1) / r.recent.length);
    g.fillStyle = Math.abs(off) <= PERFECT ? "#2b1d12" : "#9e2b25";
    g.fillRect(x - 1.5, y - 6, 3, 12);
  });
  g.globalAlpha = 1;
  g.font = `600 10px ui-sans-serif, system-ui, sans-serif`;
  g.fillStyle = "#6e5843";
  g.textAlign = "right";
  g.fillText("early", cx - w / 2 - 12, y + 1);
  g.textAlign = "left";
  g.fillText("late", cx + w / 2 + 12, y + 1);
  g.textAlign = "center";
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

  // The open warp: a shaded shed behind cream threads.
  const shed = g.createLinearGradient(0, 0, 0, fellY);
  shed.addColorStop(0, "rgba(201,180,145,0)");
  shed.addColorStop(0.25, "rgba(201,180,145,0.55)");
  shed.addColorStop(1, "rgba(176,150,112,0.85)");
  g.fillStyle = shed;
  g.fillRect(x0, 0, clothW, fellY);
  g.fillStyle = "rgba(60,40,20,0.06)";
  for (let l = 1; l < 4; l += 2) g.fillRect(x0 + l * laneW, 0, laneW, fellY);

  // Warp threads: a dark edge, then the thread.
  for (let x = 0; x < COLS; x++) {
    const px = x0 + x * cell + cell / 2;
    g.strokeStyle = "rgba(70,48,26,0.35)";
    g.lineWidth = Math.max(1.5, cell * 0.42);
    g.beginPath(); g.moveTo(px, 0); g.lineTo(px, fellY); g.stroke();
    g.strokeStyle = r.song.warp;
    g.lineWidth = Math.max(1, cell * 0.26);
    g.beginPath(); g.moveTo(px, 0); g.lineTo(px, fellY); g.stroke();
  }

  // Beat lines that drift down with the music.
  g.strokeStyle = "rgba(60,40,20,0.12)";
  g.lineWidth = 1;
  for (let b = Math.ceil(beat); b < beat + LEAD / r.spb + 1; b++) {
    const y = fellY - AIM - (r.t0 + b * r.spb - t) * speed;
    if (y < 0 || y > fellY - AIM) continue;
    g.globalAlpha = b % BEATS_PER_BAR === 0 ? 1 : 0.45;
    g.beginPath(); g.moveTo(x0, y); g.lineTo(x0 + clothW, y); g.stroke();
  }
  g.globalAlpha = 1;

  // Lane dividers.
  g.fillStyle = "rgba(90,58,30,0.28)";
  for (let l = 1; l < 4; l++) g.fillRect(Math.round(x0 + l * laneW) - 1, 0, 2, fellY);

  // Lane flashes: a hit lights its lane in the weft color, a miss in madder.
  const weftNow = r.song.wefts[r.notes.find((n) => !n.done)?.section ?? r.song.wefts.length - 1];
  for (const f of r.flashes) {
    const age = t - f.at;
    if (age > 0.3) continue;
    const a = 1 - age / 0.3;
    if (f.mark === "miss" || f.mark === "stray") {
      g.fillStyle = `rgba(158,43,37,${0.16 * a})`;
      g.fillRect(x0 + f.lane * laneW, 0, laneW, fellY);
      continue;
    }
    g.globalAlpha = (f.mark === "perfect" ? 0.3 : 0.16) * a;
    g.fillStyle = weftNow;
    g.fillRect(x0 + f.lane * laneW, 0, laneW, fellY);
    g.globalAlpha = 1;
    g.fillStyle = `rgba(255,250,236,${(f.mark === "perfect" ? 0.7 : 0.35) * a})`;
    g.fillRect(x0 + f.lane * laneW, fellY - 60, laneW, 60);
  }

  // The beater strikes on every pick and springs back.
  const calm = reducedMotion.matches;
  const strike = Math.max(0, 1 - (t - r.lastHit) / 0.12);
  const by = fellY - 4 - (calm ? 0 : strike * 7);
  const pulse = Math.max(0, 1 - (((beat % 1) + 1) % 1) * 4);
  g.fillStyle = "#5a3a1e";
  g.fillRect(x0 - 14, by, clothW + 28, 12);
  g.fillStyle = `rgba(255,236,200,${0.25 * pulse + 0.35 * strike})`;
  g.fillRect(x0 - 14, by, clothW + 28, 12);

  // Landing slots: a hollow shuttle per lane, pressed in while held. Shuttles draw over them.
  const sw = laneW * 0.78, sh = Math.max(10, sw * 0.2);
  g.font = `600 ${Math.max(11, Math.min(14, laneW * 0.13))}px ui-sans-serif, system-ui, sans-serif`;
  g.textAlign = "center";
  g.textBaseline = "middle";
  for (let l = 0; l < 4; l++) {
    const cx = x0 + (l + 0.5) * laneW;
    slot(cx, fellY - AIM, sw, sh, held[l]);
    g.fillStyle = held[l] ? "#f3ecde" : "#5a3a1e";
    g.fillText(KEYS[l].toUpperCase(), cx, fellY - AIM);
  }

  // Shuttles, aimed at the slots.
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
  const slide = calm ? 0 : Math.max(0, 1 - (t - r.lastHit) / 0.08);
  g.save();
  g.beginPath();
  g.rect(x0, fellY + 8, clothW, H - fellY);
  g.clip();
  drawCloth(g, rows, { x: x0, y: fellY + 8 - slide * cell, cell, warp: r.song.warp, newestFirst: true, max: maxRows });
  g.restore();
  const grad = g.createLinearGradient(0, H - 60, 0, H);
  grad.addColorStop(0, "rgba(243,236,222,0)");
  grad.addColorStop(1, "rgba(243,236,222,1)");
  g.fillStyle = grad;
  g.fillRect(x0 - 2, H - 60, clothW + 4, 60);

  // Marks, on a linen tag so they read over the warp.
  g.font = `italic 600 ${Math.max(12, Math.min(22, laneW * 0.2))}px "Iowan Old Style", Palatino, Georgia, serif`;
  for (const f of r.flashes) {
    const age = t - f.at;
    if (age > 0.6 || f.mark === "stray") continue;
    const cx = x0 + (f.lane + 0.5) * laneW, y = fellY - 58 - age * 30;
    const text = f.mark;
    const tw = g.measureText(text).width + 14;
    g.globalAlpha = 1 - age / 0.6;
    g.fillStyle = "rgba(251,247,238,0.92)";
    g.fillRect(cx - tw / 2, y - 13, tw, 26);
    g.fillStyle = f.mark === "perfect" ? "#2b1d12" : f.mark === "miss" ? "#9e2b25" : "#6b4a2a";
    g.fillText(text, cx, y + 1);
  }
  g.globalAlpha = 1;

  if (r.joined && t - r.joined.at < 1.4) {
    g.globalAlpha = Math.min(1, 1.4 - (t - r.joined.at));
    g.font = `italic 600 ${Math.max(16, Math.min(24, laneW * 0.2))}px "Iowan Old Style", Palatino, Georgia, serif`;
    const jw = g.measureText(r.joined.text).width + 24;
    g.fillStyle = "rgba(90,58,30,0.92)";
    g.fillRect(x0 + clothW / 2 - jw / 2, fellY * 0.3 - 18, jw, 36);
    g.fillStyle = "#fbf7ee";
    g.fillText(r.joined.text, x0 + clothW / 2, fellY * 0.3 + 1);
    g.globalAlpha = 1;
  }

  // Streak and timing meter at the top of the warp.
  meter(r, x0 + clothW / 2, 26, Math.min(200, clothW * 0.5));
  if (r.streak >= 4) {
    g.font = `600 ${Math.max(15, Math.min(20, laneW * 0.17))}px "Iowan Old Style", Palatino, Georgia, serif`;
    g.textAlign = "left";
    // Under the meter, on a linen tag, so it never runs into the early label.
    const label = `${r.streak} in a row`;
    // Under the meter, centered between lanes 2 and 3, clear of most shuttles' paths.
    const lw = g.measureText(label).width + 12;
    const lx = x0 + clothW / 2 - lw / 2;
    g.fillStyle = "rgba(251,247,238,0.92)";
    g.fillRect(lx, 46, lw, 26);
    g.fillStyle = "#2b1d12";
    g.fillText(label, lx + 6, 60);
    g.textAlign = "center";
  }

  // Count-in.
  if (beat < 0 && beat > -BEATS_PER_BAR) {
    g.font = `600 64px "Iowan Old Style", Palatino, Georgia, serif`;
    g.fillStyle = "rgba(43,29,18,0.8)";
    g.fillText(String(Math.ceil(-beat)), W / 2, fellY * 0.45);
    const hint = matchMedia("(pointer: coarse)").matches ? "Tap each lane as its shuttle meets the slot" : "Press D F J K as each shuttle meets its slot";
    g.font = `600 ${Math.max(13, Math.min(17, laneW * 0.15))}px ui-sans-serif, system-ui, sans-serif`;
    const hw = g.measureText(hint).width + 20;
    g.fillStyle = "rgba(251,247,238,0.92)";
    g.fillRect(W / 2 - hw / 2, fellY * 0.45 + 40, hw, 30);
    g.fillStyle = "#2b1d12";
    g.fillText(hint, W / 2, fellY * 0.45 + 56);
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
  bg.strokeStyle = "rgba(90,58,30,0.25)";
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
    // Skip beats that are already past (a hidden tab, a long hitch) instead of bursting them.
    if (!running || at < synth.ctx.currentTime - 0.02) continue;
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
        // The bass walks in eighths once the band has joined.
        synth.bass(r.song.root + chord[0] - (inBar % 2 ? 0 : 12), audioAt(t + r.spb / 2), r.spb / 2);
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
  useAudioClock = !bot && !!synth && synth.ctx.state === "running";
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
  };
  if (useAudioClock) audioSynced = true;
  $("hud-title").textContent = song.title;
  $("hud-meta").textContent = `${song.bpm} bpm · ${notes.length} picks`;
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
  r.recent.push(offset);
  if (r.recent.length > 8) r.recent.shift();
  synth?.pluck(n.midi, synth.ctx.currentTime, mark === "perfect");
  // From 16 in a row, a quiet third above joins every pick.
  if (r.streak >= 16 && synth) synth.pluck(n.midi + (n.lane % 2 ? 3 : 4), synth.ctx.currentTime + 0.01, false);
  if (r.streak === 8 || r.streak === 16) r.joined = { at: vnow(), text: r.streak === 8 ? "The band joins" : "Harmony joins" };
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
  schedule(r);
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
  if (isBest && !bot) {
    store.set(`loom:best:${r.song.id}`, JSON.stringify({ score: t.score, grade: t.grade }));
    store.set(`loom:cloth:${r.song.id}`, r.notes.map((n) => `${n.lane}${MARK_CODE[(n.pick ?? { mark: "miss" as Mark }).mark]}`).join(""));
  }

  $("res-song").textContent = `${r.song.title} · ${r.song.bpm} bpm`;
  $("res-grade").textContent = t.grade;
  $("res-note").textContent = GRADE_NOTES[t.grade];
  $("res-score").textContent = String(t.score);
  $("res-best").textContent = isBest && prev ? "New best" : prev ? `Best ${prev.score}` : "First bolt";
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
  $("res-hear").textContent = "Hear your cloth";

  show("result");
  $("res-grade").focus({ preventScroll: true });
  // Play the cloth back straight away: it is the point of the result screen.
  if (!bot && t.miss < t.total) setTimeout(() => { if (document.body.dataset.screen === "result" && !replay) void hearCloth(); }, 900);
  const done = { song: r.song.id, ...t, samples: samplesLoaded, audio: synth ? synth.ctx.state : "none" };
  if (bot && params.has("hear")) {
    // Headless check of the replay: start it and report whether it is running.
    hearCloth().then(() => report({ ...done, hear: replay ? "playing" : "none", head: !$("playhead").hidden }), (e) => report({ ...done, error: String(e) }));
  } else report(done);
}

let lastBolt: { song: Song; rows: Row[]; grade: string; score: number; notes: Live[] } | null = null;

// ---------- hear your cloth ----------

let replay: { bus: Bus; raf: number; base: number; spb: number; end: number } | null = null;
let replayToken = 0;

function stopReplay() {
  replayToken++;
  if (!replay) return;
  cancelAnimationFrame(replay.raf);
  synth?.closeBus(replay.bus);
  replay = null;
  $("playhead").hidden = true;
  $("res-hear").textContent = "Hear your cloth";
}

/** Plays back the melody you wove over the band: slips off-time, gaps silent. */
async function hearCloth() {
  if (replay) { stopReplay(); return; }
  if (!lastBolt) return;
  const token = ++replayToken;
  if (!synth) { try { synth = new Synth(); } catch { return; } }
  try { await Promise.race([synth.resume(), new Promise((r) => setTimeout(r, 400))]); } catch { /* audio blocked */ }
  // A second click, Esc, R or a new song while waiting cancels this one.
  if (token !== replayToken || document.body.dataset.screen !== "result") return;
  if (synth.ctx.state !== "running" && !bot) { $("res-hear").textContent = "Sound is blocked"; return; }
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
  $("res-hear").textContent = "Stop";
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
  const caption = `${grade} · ${score} · ${song.bpm} bpm · woven ${date} on Loom`;
  const cv = document.createElement("canvas");
  const probe = cv.getContext("2d")!;
  probe.font = `16px ui-sans-serif, system-ui, sans-serif`;
  cv.width = Math.ceil(Math.max(COLS * cell, probe.measureText(caption).width) + pad * 2);
  cv.height = rows.length * cell + pad * 2 + label;
  const c = cv.getContext("2d")!;
  c.fillStyle = "#f3ecde";
  c.fillRect(0, 0, cv.width, cv.height);
  drawCloth(c, rows, { x: Math.round((cv.width - COLS * cell) / 2), y: pad, cell, warp: song.warp });
  const ly = pad + rows.length * cell + 30;
  c.fillStyle = "#2b1d12";
  c.font = `600 30px "Iowan Old Style", Palatino, Georgia, serif`;
  c.fillText(`${song.title}`, pad, ly + 28);
  c.font = `16px ui-sans-serif, system-ui, sans-serif`;
  c.fillStyle = "#5a3a1e";
  c.fillText(caption, pad, ly + 58);
  cv.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `loom-${song.id}-${score}.png`;
    document.body.append(a);
    a.click();
    a.remove();
    // Hosts that embed the game in a sandboxed iframe may block downloads: open the picture too.
    if (window.self !== window.top) window.open(a.href, "_blank");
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
  (document.querySelector(".song") as HTMLElement | null)?.focus({ preventScroll: true });
}

// ---------- input ----------

window.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const key = e.key.toLowerCase();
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
}

const auto = params.get("auto");
if (auto) {
  const song = SONGS.find((s) => s.id === auto);
  if (song) start(song);
}
