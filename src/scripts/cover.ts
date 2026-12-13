// Cover and social image mode (?cover). Not linked from the game; used by
// scripts/browser-check.ts to shoot docs/cover.png and public/social.png.
import { SONGS, buildChart } from "../lib/songs.ts";
import { drawCloth, COLS, type Row } from "../lib/cloth.ts";

export function renderCover(): void {
  document.body.innerHTML = `<main class="cover">
      <div class="band words">
        <h1>loom</h1>
        <p class="tag">Play the melody.<br />Weave the cloth.</p>
        <p class="keys"><kbd>D</kbd><kbd>F</kbd><kbd>J</kbd><kbd>K</kbd></p>
      </div>
      <div class="cloths">
        <canvas data-song="linen"></canvas>
        <canvas data-song="cochineal"></canvas>
        <canvas data-song="madder"></canvas>
      </div>
    </main>`;
  const style = document.createElement("style");
  style.textContent = `
  .cover { position: relative; width: calc(100 * var(--uw)); height: calc(100 * var(--u)); overflow: hidden; }
  .words { position: absolute; left: 0; right: 0; top: calc(26 * var(--u)); padding: calc(5 * var(--u)) calc(7 * var(--uw)); display: grid; gap: calc(2.4 * var(--u)); z-index: 1; }
  .words h1 { font-size: calc(13.5 * var(--u)); line-height: 0.8; }
  .words .tag { font-size: calc(4.4 * var(--u)); }
  .words kbd { font-size: calc(2.6 * var(--u)); }
  .cloths { position: absolute; right: calc(6 * var(--uw)); top: 0; display: flex; gap: calc(3 * var(--u)); z-index: 2; }
  .cloths canvas { display: block; width: calc(14 * var(--uw)); height: auto; image-rendering: pixelated; box-shadow: 0 calc(1.2 * var(--u)) 0 calc(-0.4 * var(--u)) rgb(0 0 0 / 0.45), 0 calc(3 * var(--u)) calc(6 * var(--u)) rgb(0 0 0 / 0.5); }
  .cloths canvas:nth-child(1) { margin-top: calc(-12 * var(--u)); }
  .cloths canvas:nth-child(2) { margin-top: calc(-26 * var(--u)); }
  .cloths canvas:nth-child(3) { margin-top: calc(-4 * var(--u)); }
`;
  document.head.append(style);

                  const q = new URLSearchParams(location.search);
  const w = Number(q.get("w")) || window.innerWidth;
  const h = Number(q.get("h")) || window.innerHeight;
  document.documentElement.style.setProperty("--u", `${h / 100}px`);
  document.documentElement.style.setProperty("--uw", `${w / 100}px`);
      document.querySelectorAll<HTMLCanvasElement>("canvas[data-song]").forEach((cv, k) => {
        const song = SONGS.find((s) => s.id === cv.dataset.song)!;
        const notes = buildChart(song);
        const cell = Math.max(4, Math.round(h / 130));
        const rows = Math.ceil((h * 1.1) / cell);
        cv.width = COLS * cell;
        cv.height = rows * cell;
        const ctx = cv.getContext("2d")!;
        const list: Row[] = [];
        for (let r = 0; r < rows; r++) {
          const n = notes[(r + k * 9) % notes.length];
          // One slipped and one missed pick in the last strip, as a real run would have.
          const mark: Row["mark"] = k === 2 && r === Math.floor(rows * 0.62) ? "miss" : k === 2 && r === Math.floor(rows * 0.4) ? "late" : "perfect";
          list.push({ lane: n.lane, mark, weft: song.wefts[Math.floor(r / (rows / 3)) % song.wefts.length] });
        }
        drawCloth(ctx, list, { x: 0, y: 0, cell, warp: song.warp });
      });
    }
