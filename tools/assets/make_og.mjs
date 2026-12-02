// Renders public/og.png (1200x630): a Fire Mage build in the built app (vite preview must be running on :4173).
// Usage: npm run build && (npm run preview &) && node tools/assets/make_og.mjs
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";

const BASE = process.env.BASE ?? "http://localhost:4173/talentcalc/";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.addInitScript(() => localStorage.setItem("talentcalc.betaNoticeDismissed", "1"));
await page.goto(BASE);
await page.getByRole("button", { name: "Mage", exact: true }).click();

// All of Fire (46 points) in tier order, then the free first-tier Frost nodes for the last 5 points.
const click = async (tree, name, times) => {
  const node = page.getByTestId(`tree-${tree}`).getByRole("button", { name: new RegExp("^" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ",") });
  for (let i = 0; i < times; i++) await node.click();
};
const build = process.env.BUILD ?? "1.60.1.71139";
const data = JSON.parse(readFileSync(`data/generated/${build}/talents/mage.json`, "utf8"));
const plan = (spec) =>
  [...data.specs[spec].talents].sort((a, b) => a.tier - b.tier || a.col - b.col).map((t) => [t.name, t.maxRank]);
for (const [name, max] of plan(1)) await click(1, name, max);
let left = 5;
for (const t of data.specs[2].talents.filter((t) => t.tier === 1)) {
  const n = Math.min(t.maxRank, left);
  if (n > 0) await click(2, t.name, n);
  left -= n;
}
await page.mouse.move(0, 0);
await page.waitForLoadState("networkidle");
await page.waitForTimeout(500);
await page.screenshot({ path: "public/og.png", clip: { x: 0, y: 0, width: 1200, height: 630 } });
await browser.close();
