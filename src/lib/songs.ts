// Songs and charts. A chart is written as bars of eight eighth-note steps:
// "." is a rest, "1" to "4" is a pick on that lane (D F J K).
// The lane is also the treadle, so the melody draws the pattern in the cloth.

export interface Song {
  id: string;
  title: string;
  blurb: string;
  bpm: number;
  /** MIDI note of the key's root (melody plays an octave above). */
  root: number;
  /** Chord per bar, as semitones above the root, cycled. */
  chords: number[][];
  /** Undyed warp colour, then one weft colour per eight-bar section. */
  warp: string;
  wefts: string[];
  bars: string[];
  level: "gentle" | "steady" | "brisk" | "deft";
}

export interface Note {
  /** Index in the chart. */
  i: number;
  /** Beat from the start of the song (count-in not included). */
  beat: number;
  lane: number;
  bar: number;
  /** Section index, which picks the weft colour. */
  section: number;
  /** MIDI pitch of the melody note. */
  midi: number;
}

const PENTA = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21];

const I = [0, 4, 7];
const vi = [-3, 0, 4];
const IV = [5, 9, 12];
const V = [7, 11, 14];
const ii = [2, 5, 9];

function rep(list: string[], n: number): string[] {
  const out: string[] = [];
  for (let k = 0; k < n; k++) out.push(...list);
  return out;
}

export const SONGS: Song[] = [
  {
    id: "linen",
    title: "Linen",
    blurb: "A slow first bolt: a simple tune in quarter notes.",
    bpm: 84,
    root: 57,
    chords: [I, vi, IV, V],
    warp: "#ece2cc",
    wefts: ["#6f7f4f", "#c48f2c", "#8f3526"],
    level: "gentle",
    bars: [
      "1.2.3.3.", "2.1.2...", "3.4.3.2.", "1.2.1...",
      "1.2.3.4.", "4.3.2.1.", "2.3.2.1.", "1.....1.",
      "2.2.3.4.", "4.3.2.3.", "4.4.3.2.", "1.2.3...",
      "4.3.2.1.", "2.3.4.3.", "2.1.2.3.", "4.....3.",
      "1.2.3.4.", "3.2.1...", "2.3.4.4.", "3.2.3...",
      "1.2.3.3.", "4.3.2.1.", "2.3.2.1.", "1.......",
    ],
  },
  {
    id: "cochineal",
    title: "Cochineal",
    blurb: "Eighth notes that climb and fall like a diamond twill.",
    bpm: 100,
    root: 50,
    chords: [vi, IV, I, V],
    warp: "#efe7d6",
    wefts: ["#b02e55", "#d4697e", "#6a1530"],
    level: "steady",
    bars: [
      ...rep(["1.2.3.4.", "3.2.1.2."], 2),
      ...rep(["12341234", "3.2.1..."], 2),
      ...rep(["1234.321", "2.3.4..."], 2),
      ...rep(["12343212", "34.3.21."], 2),
      ...rep(["1234.4.4", "3214.1.1"], 2),
      ...rep(["12343212", "1234...."], 2),
    ],
  },
  {
    id: "madder",
    title: "Madder",
    blurb: "Off-beat picks and quick turns for a red that takes practice.",
    bpm: 116,
    root: 52,
    chords: [I, ii, IV, V],
    warp: "#f1e4d0",
    wefts: ["#9e2b25", "#c8663a", "#6b1d1a"],
    level: "brisk",
    bars: [
      ...rep(["1.2.3.4.", "1..2..3."], 2),
      ...rep([".1.2.3.4", "3.21.2.3"], 2),
      ...rep(["1..23..4", "4.3.21.2"], 2),
      ...rep(["12.34.32", "1.2..34."], 2),
      ...rep(["1234.432", "1.21.2.."], 2),
      ...rep(["1.23.4.3", "21.2.3.."], 2),
    ],
  },
  {
    id: "walnut",
    title: "Walnut",
    blurb: "Runs of eighths at speed, for a dark cloth with no gaps.",
    bpm: 126,
    root: 48,
    chords: [vi, ii, V, I],
    warp: "#efe5d1",
    wefts: ["#5b3a22", "#a0662d", "#2f1f14"],
    level: "deft",
    bars: [
      ...rep(["12341234", "3.2.1.2."], 2),
      ...rep(["1234.321", "23432.1."], 2),
      ...rep([".1.2.3.4", "43214321"], 2),
      ...rep(["12343212", "1.23.4.."], 2),
      ...rep(["4.3.2123", "4321.234"], 2),
      ...rep(["12343212", "34321..."], 2),
    ],
  },
];

export const BEATS_PER_BAR = 4;

export function songById(id: string): Song | undefined {
  return SONGS.find((s) => s.id === id);
}

export function chordForBar(song: Song, bar: number): number[] {
  return song.chords[bar % song.chords.length];
}

/** Picks the pentatonic note for a lane that sits best over the bar's chord. */
export function pitchFor(song: Song, bar: number, lane: number): number {
  const chord = chordForBar(song, bar);
  // Shift the four-lane window so lane 1 starts near the chord's lowest tone.
  const low = ((chord[0] % 12) + 12) % 12;
  let start = 0;
  let best = 99;
  for (let k = 0; k < 4; k++) {
    const d = Math.abs((PENTA[k] % 12) - low);
    if (d < best) { best = d; start = k; }
  }
  return song.root + 12 + PENTA[start + lane];
}

export function buildChart(song: Song): Note[] {
  const notes: Note[] = [];
  song.bars.forEach((bar, b) => {
    if (bar.length !== 8) throw new Error(`${song.id} bar ${b + 1} must have 8 steps`);
    for (let s = 0; s < 8; s++) {
      const ch = bar[s];
      if (ch === ".") continue;
      const lane = Number(ch) - 1;
      if (!(lane >= 0 && lane <= 3)) throw new Error(`${song.id} bar ${b + 1}: bad step "${ch}"`);
      notes.push({
        i: notes.length,
        beat: b * BEATS_PER_BAR + s / 2,
        lane,
        bar: b,
        section: Math.min(song.wefts.length - 1, Math.floor(b / 8)),
        midi: pitchFor(song, b, lane),
      });
    }
  });
  return notes;
}

export function songBeats(song: Song): number {
  return song.bars.length * BEATS_PER_BAR;
}

export function secondsPerBeat(song: Song): number {
  return 60 / song.bpm;
}

export function songSeconds(song: Song): number {
  return songBeats(song) * secondsPerBeat(song);
}
