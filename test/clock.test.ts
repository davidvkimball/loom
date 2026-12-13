import { test } from "node:test";
import assert from "node:assert/strict";
import { playable } from "../src/lib/clock.ts";

test("a beat just behind a freshly woken audio clock is skipped, not scheduled at a negative time", () => {
  // The case that stopped perfect runs: the context resumed late, its clock reads 4 ms,
  // and the next pad lands 15 ms before zero.
  assert.equal(playable(-0.0157, 0.004, true), false);
  assert.equal(playable(0.003, 0.004, true), false);
});

test("beats ahead of the audio clock are scheduled; nothing plays while audio is blocked", () => {
  assert.equal(playable(0.25, 0.004, true), true);
  assert.equal(playable(0.004, 0.004, true), true);
  assert.equal(playable(0.25, 0, false), false);
  assert.equal(playable(Number.NaN, 0, true), false);
});
