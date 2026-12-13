// Cover and social image mode (?cover). Not linked from the game; used by
// scripts/browser-check.ts to shoot docs/cover.png and public/social.png.
import { SONGS, buildChart } from "../lib/songs.ts";
import { drawCloth, COLS, type Row } from "../lib/cloth.ts";

export function renderCover(): void {
  document.body.innerHTML = `<main class="cover">
      <div class="words">
        <p class="eyebrow">A rhythm game</p>
        <h1>Loom</h1>
        <p class="tag">Play the melody.<br />Weave the cloth.</p>
        <p class="keys"><kbd>D</kbd><kbd>F</kbd><kbd>J</kbd><kbd>K</kbd></p>
      </div>
      <div class="cloths">
        <canvas data-song="linen"></canvas>
        <canvas data-song="indigo"></canvas>
        <canvas data-song="madder"></canvas>
      </div>
    </main>`;
  const style = document.createElement("style");
  style.textContent = `
  html, body { margin: 0; }
  body {
    background-color: #f3ecde;
    background-image:
      repeating-linear-gradient(0deg, rgba(90,58,30,0.035) 0 1px, transparent 1px 3px),
      repeating-linear-gradient(90deg, rgba(90,58,30,0.03) 0 1px, transparent 1px 4px);
    color: #2b1d12;
    font-family: ui-sans-serif, system-ui, sans-serif;
  }
  .cover { width: calc(100 * var(--uw)); height: calc(100 * var(--u)); display: grid; grid-template-columns: 1.2fr 1fr; align-items: center; padding: 0 0 0 calc(8 * var(--uw)); overflow: hidden; }
  .eyebrow { font: 600 calc(2.1 * var(--u))/1 ui-sans-serif, system-ui, sans-serif; letter-spacing: 0.16em; text-transform: uppercase; color: #6e5843; margin: 0; }
  h1 { font: 600 calc(22 * var(--u))/0.9 "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif; margin: calc(5 * var(--u)) 0 calc(3 * var(--u)) calc(-0.5 * var(--u)); letter-spacing: -0.02em; }
  .tag { font: calc(4.6 * var(--u))/1.3 "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif; margin: 0 0 calc(4 * var(--u)); }
  .keys { display: flex; gap: calc(1 * var(--u)); margin: 0; }
  kbd { font: 600 calc(2.6 * var(--u))/1 ui-sans-serif, system-ui, sans-serif; border: calc(0.3 * var(--u)) solid #5a3a1e; border-radius: calc(0.6 * var(--u)); padding: calc(1 * var(--u)) calc(1.4 * var(--u)); background: #fbf7ee; min-width: calc(2.4 * var(--u)); text-align: center; }
  .cloths { margin-left: calc(5 * var(--uw)); display: flex; gap: calc(3 * var(--u)); justify-content: center; height: calc(100 * var(--u)); align-items: flex-start; transform: rotate(-8deg); transform-origin: center; }
  .cloths canvas { width: auto; height: calc(115 * var(--u)); margin-top: calc(-8 * var(--u)); box-shadow: 0 calc(2 * var(--u)) calc(5 * var(--u)) rgba(43,29,18,0.3); }
  .cloths canvas:nth-child(2) { margin-top: calc(-14 * var(--u)); }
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
