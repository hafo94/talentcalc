// Renders public/favicon.svg into favicon-32.png and apple-touch-icon.png (180x180) with Chromium.
// Usage: node tools/assets/make_icons.mjs   (needs the Playwright browsers; do not run `playwright install` here)
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";

const svg = readFileSync("public/favicon.svg", "utf8");
const browser = await chromium.launch();
for (const [file, size] of [
  ["public/favicon-32.png", 32],
  ["public/apple-touch-icon.png", 180],
]) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(
    `<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
  );
  writeFileSync(file, await page.screenshot({ omitBackground: true }));
  await page.close();
}
await browser.close();
