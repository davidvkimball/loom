import { defineConfig } from "astro/config";
import { readFile, writeFile } from "node:fs/promises";

// After the build:
// 1. Rewrite root-absolute asset links to relative ones, so the game works from any
//    folder or subpath (game hosts often serve each game under its own path).
// 2. Inline the game script. Hosts that embed games in a sandboxed iframe give the page
//    an opaque origin, and browsers fetch external module scripts with CORS, so without
//    an Access-Control-Allow-Origin header the script would never run. Inline scripts
//    need no fetch.
const portableBuild = {
  name: "portable-build",
  hooks: {
    "astro:build:done": async ({ dir }) => {
      const file = new URL("index.html", dir);
      let html = await readFile(file, "utf8");
      html = html.replace(/(\s(?:src|href)=")\/(?!\/)/g, "$1./");
      const scripts = [...html.matchAll(/<script type="module" src="\.\/([^"]+)"><\/script>/g)];
      for (const [tag, src] of scripts) {
        const code = await readFile(new URL(src, dir), "utf8");
        if (/\bimport\s*[\s{*("'][^;]*["']\.{0,2}\//.test(code)) {
          throw new Error(`portable-build: ${src} imports other chunks; cannot inline`);
        }
        const safe = code.replace(/<\/script/gi, "<\\/script");
        html = html.replace(tag, () => `<script type="module">${safe}</script>`);
      }
      await writeFile(file, html);
    },
  },
};

export default defineConfig({ integrations: [portableBuild] });
