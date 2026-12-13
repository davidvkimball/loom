// The cloth. Warp threads are threaded on four shafts in a pointed draft
// (1 2 3 4 3 2), and every pick lifts two shafts by its lane (a 2/2 twill
// tie-up). A melody that walks up and down the lanes weaves diamonds.

import type { Mark } from "./judge.ts";

export const COLS = 42;
const THREADING = [0, 1, 2, 3, 2, 1];

export interface Row {
  lane: number;
  mark: Mark;
  weft: string;
}

export function shaft(x: number): number {
  return THREADING[((x % THREADING.length) + THREADING.length) % THREADING.length];
}

/** Which thread shows at column x for a pick. "gap" means the pick was missed. */
export function cell(row: Row, x: number): "warp" | "weft" | "gap" {
  if (row.mark === "miss") return "gap";
  // An early or late pick is beaten in crooked: the pattern slips one thread.
  const slip = row.mark === "early" ? 1 : row.mark === "late" ? -1 : 0;
  const d = (((shaft(x + slip) - row.lane) % 4) + 4) % 4;
  return d < 2 ? "warp" : "weft";
}

export function rowString(row: Row, cols = COLS): string {
  let s = "";
  for (let x = 0; x < cols; x++) {
    const c = cell(row, x);
    s += c === "warp" ? "|" : c === "weft" ? "-" : " ";
  }
  return s;
}

export function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(amt < 0 ? v * (1 + amt) : v + (255 - v) * amt)));
  const h2 = (v: number) => f(v).toString(16).padStart(2, "0");
  return `#${h2((n >> 16) & 255)}${h2((n >> 8) & 255)}${h2(n & 255)}`;
}

export interface DrawOpts {
  x: number;
  y: number;
  cell: number;
  cols?: number;
  warp: string;
  /** Draw newest rows first (top) instead of oldest first. */
  newestFirst?: boolean;
  /** Most rows to draw. */
  max?: number;
}

/** Draws rows of cloth. Each pick is one row, cell tall. */
export function drawCloth(ctx: CanvasRenderingContext2D, rows: Row[], o: DrawOpts): void {
  const cols = o.cols ?? COLS;
  const c = o.cell;
  const n = Math.min(rows.length, o.max ?? rows.length);
  const warpLight = shade(o.warp, 0.35);
  const warpDark = shade(o.warp, -0.18);
  const ground = shade(o.warp, -0.55);
  for (let k = 0; k < n; k++) {
    const row = o.newestFirst ? rows[rows.length - 1 - k] : rows[k];
    const y = o.y + k * c;
    if (row.mark === "miss") {
      // A skipped pick: the warp floats over a gap.
      ctx.fillStyle = ground;
      ctx.fillRect(o.x, y, cols * c, c);
      for (let x = 0; x < cols; x++) {
        ctx.fillStyle = warpDark;
        ctx.fillRect(o.x + x * c + c * 0.25, y, c * 0.5, c);
      }
      continue;
    }
    // A slipped pick is beaten in loose: paler, as well as shifted a thread.
    const slipped = row.mark === "early" || row.mark === "late";
    const weftBase = slipped ? shade(row.weft, 0.3) : row.weft;
    const weftDark = shade(weftBase, -0.3);
    const weftLight = shade(weftBase, 0.22);
    for (let x = 0; x < cols; x++) {
      const px = o.x + x * c;
      if (cell(row, x) === "warp") {
        ctx.fillStyle = o.warp;
        ctx.fillRect(px, y, c, c);
        ctx.fillStyle = warpLight;
        ctx.fillRect(px + c * 0.3, y, c * 0.25, c);
        ctx.fillStyle = warpDark;
        ctx.fillRect(px, y, c * 0.12, c);
        ctx.fillRect(px + c * 0.88, y, c * 0.12, c);
      } else {
        ctx.fillStyle = weftBase;
        ctx.fillRect(px, y, c, c);
        ctx.fillStyle = weftLight;
        ctx.fillRect(px, y + c * 0.25, c, c * 0.22);
        ctx.fillStyle = weftDark;
        ctx.fillRect(px, y + c * 0.85, c, c * 0.15);
      }
    }
  }
}
