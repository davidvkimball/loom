// Audio scheduling guards. Pure functions, no Web Audio.

/**
 * Whether a sound for context time `at` can still be scheduled. Web Audio throws on a
 * negative start time, and right after a late resume() the context clock sits near 0 while
 * the song's next beat maps a few milliseconds into the past. A throw there used to end the
 * frame loop, so a run with blocked audio stopped mid-song.
 */
export function playable(at: number, current: number, running: boolean): boolean {
  return running && Number.isFinite(at) && at >= Math.max(0, current);
}
