// Timing judgement and scoring. Pure functions, no DOM.

export const PERFECT = 0.05; // seconds either side
export const GOOD = 0.11;

export type Mark = "perfect" | "early" | "late" | "miss";

export interface Pick {
  mark: Mark;
  /** Seconds the tap was off: negative is early. 0 for a miss. */
  offset: number;
}

export function judge(offset: number): Mark | null {
  const a = Math.abs(offset);
  if (a <= PERFECT) return "perfect";
  if (a <= GOOD) return offset < 0 ? "early" : "late";
  return null;
}

/**
 * Finds the note a tap belongs to: the closest open note on that lane
 * within the good window. Returns its index or -1.
 */
export function matchTap(
  notes: { time: number; lane: number; done: boolean }[],
  lane: number,
  tapTime: number,
): number {
  let best = -1;
  let bestGap = GOOD + 1e-9;
  for (let k = 0; k < notes.length; k++) {
    const n = notes[k];
    if (n.done || n.lane !== lane) continue;
    const gap = Math.abs(tapTime - n.time);
    if (gap <= bestGap) { best = k; bestGap = gap; }
    if (n.time - tapTime > GOOD) break;
  }
  return best;
}

export interface Tally {
  total: number;
  perfect: number;
  good: number;
  miss: number;
  stray: number;
  longest: number;
  /** 0 to 100 */
  score: number;
  meanOffsetMs: number;
  /** Average distance from the beat, either way. */
  spreadMs: number;
  grade: Grade;
}

export type Grade = "Fine" | "Even" | "Homespun" | "Loose";

export const GRADE_NOTES: Record<Grade, string> = {
  Fine: "Tight, even and true to the draft.",
  Even: "A clean cloth with a few soft picks.",
  Homespun: "Slubs and gaps, but it holds together.",
  Loose: "More gaps than weave. Try again at the same tempo.",
};

export function tally(picks: Pick[], stray = 0): Tally {
  let perfect = 0, good = 0, miss = 0, run = 0, longest = 0, offSum = 0, absSum = 0, offN = 0;
  for (const p of picks) {
    if (p.mark === "miss") { miss++; run = 0; continue; }
    if (p.mark === "perfect") perfect++; else good++;
    run++;
    longest = Math.max(longest, run);
    offSum += p.offset; absSum += Math.abs(p.offset); offN++;
  }
  const total = picks.length;
  const raw = total ? (perfect + good * 0.6) / total : 0;
  // Stray taps cost a little, so mashing never pays.
  const score = Math.max(0, Math.round(raw * 100 - stray * 0.5));
  return {
    total, perfect, good, miss, stray, longest, score,
    meanOffsetMs: offN ? Math.round((offSum / offN) * 1000) : 0,
    spreadMs: offN ? Math.round((absSum / offN) * 1000) : 0,
    grade: gradeFor(score, total ? miss / total : 1),
  };
}

export function gradeFor(score: number, missRate: number): Grade {
  if (score >= 92 && missRate <= 0.02) return "Fine";
  if (score >= 78 && missRate <= 0.08) return "Even";
  if (score >= 55) return "Homespun";
  return "Loose";
}

export function timingLine(meanMs: number, spreadMs = 0): string {
  if (Math.abs(meanMs) > 12) return `You played ${Math.abs(meanMs)} ms ${meanMs < 0 ? "early" : "late"} on average.`;
  if (spreadMs <= 25) return "Your picks landed right on the beat.";
  return `Centered on the beat, but picks wandered about ${spreadMs} ms either way.`;
}
