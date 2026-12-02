import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yIssues } from "./a11y";
import { blockRemoteImages, node, watchErrors } from "./helpers";

// Phase 9: Enhancement 36/0/0 (Elemental Weapons 3/3, Maelstrom Weapon 5/5, Stormstrike, Rage of the Farseer ...),
// Orc, Arcanite Reaper (encoded with encodeBuild).
const ENH = "#v2.shaman.60.0.oZIzDQoJCh0RCwsVEw0.AgXwYwAAAA";
// Holy priest 48 points with Prayer of Mending (tier 7)
const HOLY_POM = "#v1.priest.60.0.2dczCw0JCgkKCwoLCwkNDQ0LCw";

test.beforeEach(async ({ page }) => {
  await blockRemoteImages(page);
});
const num = async (page: Page, id: string) => Number(await page.getByTestId(id).textContent());

test("Enhancement: the audited talents add DPS; burst, mana-only and defensive talents say why they show none", async ({
  page,
}) => {
  const w = watchErrors(page);
  await page.goto(`./${ENH}`);
  await expect(page.getByTestId("dps-total")).toBeVisible();
  const tip = page.locator("#talent-tooltip");
  for (const name of ["Elemental Weapons", "Maelstrom Weapon", "Thundering Strikes"]) {
    await node(page, name).hover();
    await expect(tip.getByTestId("impact-prev")).toContainText(/Last point: −\d+\.\d DPS/);
    await expect(tip.getByTestId("impact-prev")).not.toContainText("−0.0 DPS");
  }
  await node(page, "Rage of the Farseer").hover();
  await expect(tip.getByTestId("impact-note")).toHaveText("Burst cooldown: counted in the simulation only.");
  await node(page, "Shamanistic Focus").hover();
  await expect(tip.getByTestId("impact-note")).toContainText("Mana only");
  await node(page, "Anticipation").hover(); // not invested: no note, a defensive talent
  await expect(page.getByTestId("dps-breakdown")).toContainText("Windfury Weapon");
  await expect(page.getByTestId("dps-breakdown")).toContainText("Maelstrom Weapon");
  await page.getByTestId("not-modeled").locator("summary").click();
  await expect(page.getByTestId("not-modeled")).toContainText("Improved Lightning Shield");
  await expect(page.getByTestId("not-modeled")).toContainText(
    "affects Lightning Shield, not in the rotation",
  );
  await expectNoSeriousA11yIssues(page, "Enhancement shaman");
  w.check();
});

test("Holy priest: Prayer of Mending heals per cast are a Healing panel setting in the link", async ({
  page,
}) => {
  const w = watchErrors(page);
  await page.goto(`./${HOLY_POM}`);
  await expect(page.getByTestId("healing-panel")).toBeVisible();
  await expect(page.getByTestId("hps-row-prayer-of-mending")).toBeVisible();
  const hps = await num(page, "hps-total");
  await page.getByTestId("heal-mending").selectOption("2");
  await expect.poll(() => new URL(page.url()).hash).toBe(`${HOLY_POM.replace("#v1", "#v2")}.CgEC`);
  await expect.poll(() => num(page, "hps-total")).toBeLessThan(hps);
  await page.goto("about:blank");
  await page.goto(`./${HOLY_POM.replace("#v1", "#v2")}.CgEC`);
  await expect(page.getByTestId("heal-mending")).toHaveValue("2");
  w.check();
});
