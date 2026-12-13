import { test } from "node:test";
import assert from "node:assert/strict";
import { SONGS, buildChart, songSeconds, pitchFor, chordForBar } from "../src/lib/songs.ts";
import { judge, matchTap, tally, gradeFor, timingLine, PERFECT, GOOD } from "../src/lib/judge.ts";
import { cell, rowString, shaft, COLS, type Row } from "../src/lib/cloth.ts";

test("every song builds a sorted, playable chart", () => {
  for (const s of SONGS) {
    const notes = buildChart(s);
    assert.ok(notes.length >= 60, `${s.id} has ${notes.length} notes`);
    for (let k = 1; k < notes.length; k++) assert.ok(notes[k].beat > notes[k - 1].beat, `${s.id} note ${k} is after the last`);
    for (const n of notes) {
      assert.ok(n.lane >= 0 && n.lane <= 3);
      assert.ok(n.section < s.wefts.length);
      assert.ok(n.midi >= 48 && n.midi <= 96, `${s.id} pitch ${n.midi}`);
    }
    const secs = songSeconds(s);
    assert.ok(secs >= 45 && secs <= 90, `${s.id} runs ${secs.toFixed(1)} s`);
  }
});

test("songs get faster in order, and the first is the sparsest", () => {
  const bpm = SONGS.map((s) => s.bpm);
  assert.deepEqual([...bpm].sort((a, b) => a - b), bpm);
  const density = SONGS.map((s) => buildChart(s).length / songSeconds(s));
  assert.ok(density[0] < density[1] && density[0] < density[2], density.join(", "));
});

test("closest notes are far enough apart to judge cleanly", () => {
  for (const s of SONGS) {
    const notes = buildChart(s);
    const gap = Math.min(...notes.slice(1).map((n, k) => n.beat - notes[k].beat)) * 60 / s.bpm;
    assert.ok(gap > GOOD * 2, `${s.id} min gap ${gap.toFixed(3)}`);
  }
});

test("melody notes rise with the lane in every bar", () => {
  for (const s of SONGS) for (let bar = 0; bar < s.bars.length; bar++) {
    const p = [0, 1, 2, 3].map((l) => pitchFor(s, bar, l));
    for (let l = 1; l < 4; l++) assert.ok(p[l] > p[l - 1]);
    assert.ok(chordForBar(s, bar).length === 3);
  }
});

test("bad charts are refused", () => {
  const bad = { ...SONGS[0], bars: ["1.2.3.5."] };
  assert.throws(() => buildChart(bad), /bad step/);
  assert.throws(() => buildChart({ ...SONGS[0], bars: ["1.2"] }), /8 steps/);
});

test("judge windows", () => {
  assert.equal(judge(0), "perfect");
  assert.equal(judge(PERFECT), "perfect");
  assert.equal(judge(-0.08), "early");
  assert.equal(judge(0.08), "late");
  assert.equal(judge(GOOD + 0.001), null);
});

test("a tap meets the closest open note on its lane only", () => {
  const notes = [
    { time: 1.0, lane: 0, done: false },
    { time: 1.3, lane: 1, done: false },
    { time: 1.6, lane: 0, done: false },
  ];
  assert.equal(matchTap(notes, 0, 1.02), 0);
  assert.equal(matchTap(notes, 1, 1.02), -1);
  assert.equal(matchTap(notes, 0, 1.55), 2);
  notes[0].done = true;
  assert.equal(matchTap(notes, 0, 1.05), -1);
  assert.equal(matchTap(notes, 0, 1.3), -1);
});

test("tally, grades and timing line", () => {
  const all = Array.from({ length: 100 }, () => ({ mark: "perfect" as const, offset: 0.01 }));
  const t = tally(all);
  assert.equal(t.score, 100);
  assert.equal(t.grade, "Fine");
  assert.equal(t.longest, 100);
  assert.equal(t.meanOffsetMs, 10);
  const mixed = [...all.slice(0, 70), ...Array.from({ length: 30 }, () => ({ mark: "miss" as const, offset: 0 }))];
  const m = tally(mixed);
  assert.equal(m.miss, 30);
  assert.equal(m.grade, "Homespun");
  assert.equal(tally(all, 40).score, 80, "stray taps cost points");
  assert.equal(tally([]).grade, "Loose");
  assert.equal(gradeFor(95, 0.05), "Even", "too many gaps for Fine");
  assert.match(timingLine(-23), /23 ms early/);
  assert.match(timingLine(3), /right on the beat/);
  assert.match(timingLine(5, 48), /wandered about 48 ms/);
  assert.equal(t.spreadMs, 10);
});

test("pointed threading and twill tie-up", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(shaft), [0, 1, 2, 3, 2, 1, 0]);
  const row = (lane: number): Row => ({ lane, mark: "perfect", weft: "#000" });
  for (let lane = 0; lane < 4; lane++) {
    const s = rowString(row(lane));
    assert.equal(s.length, COLS);
    assert.ok(s.includes("|") && s.includes("-"), "each pick shows both warp and weft");
  }
  // Walking up the lanes moves the pattern: neighbouring lanes never weave the same row.
  for (let lane = 0; lane < 3; lane++) assert.notEqual(rowString(row(lane)), rowString(row(lane + 1)));
});

test("a perfect up-and-down melody weaves a mirrored diamond", () => {
  const lanes = [0, 1, 2, 3, 2, 1, 0];
  const rows = lanes.map((lane) => rowString({ lane, mark: "perfect", weft: "#000" }, 12));
  for (let k = 0; k < 3; k++) assert.equal(rows[k], rows[6 - k], "the draft mirrors top to bottom");
});

test("slips and gaps are visible in the cloth", () => {
  const p = rowString({ lane: 1, mark: "perfect", weft: "#000" });
  assert.notEqual(rowString({ lane: 1, mark: "early", weft: "#000" }), p);
  assert.notEqual(rowString({ lane: 1, mark: "late", weft: "#000" }), p);
  assert.equal(rowString({ lane: 1, mark: "miss", weft: "#000" }).trim(), "");
  assert.equal(cell({ lane: 1, mark: "miss", weft: "#000" }, 3), "gap");
});

test("shade returns hex, so a shade of a shade still works", async () => {
  const { shade } = await import("../src/lib/cloth.ts");
  const once = shade("#3b6ea5", 0.3);
  assert.match(once, /^#[0-9a-f]{6}$/);
  assert.match(shade(once, -0.3), /^#[0-9a-f]{6}$/);
  assert.notEqual(shade(once, -0.3), "#000000");
});

test("melody and harmony notes stay in each song's pentatonic key", () => {
  for (const s of SONGS) for (let bar = 0; bar < s.bars.length; bar++) for (let lane = 0; lane < 6; lane++) {
    const d = (((pitchFor(s, bar, lane) - s.root) % 12) + 12) % 12;
    assert.ok([0, 2, 4, 7, 9].includes(d), `${s.id} bar ${bar} lane ${lane} degree ${d}`);
  }
});
