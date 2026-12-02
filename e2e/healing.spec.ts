import { expect, test, type Page } from "@playwright/test";
import { expectNoSeriousA11yIssues } from "./a11y";
import { blockRemoteImages, node, watchErrors } from "./helpers";

// Phase 8: Holy priest, 21 points in Holy (tiers 1-2): the Holy healing rotation (Renew, Greater Heal).
const HOLY = "#v1.priest.60.0.vdgzDQ0LCw";

test.beforeEach(async ({ page }) => {
  await blockRemoteImages(page);
});
const num = async (page: Page, id: string) => Number(await page.getByTestId(id).textContent());

test("healing panel: HPS, overheal and targets settings in the link, heal cards with HPM", async ({
  page,
}) => {
  const w = watchErrors(page);
  await page.goto(`./${HOLY}`);
  await expect(page.getByTestId("healing-panel")).toBeVisible();
  await expect(page.getByTestId("damage-panel")).toContainText("A healing rotation: see the Healing panel.");
  const hps = await num(page, "hps-total");
  expect(hps).toBeGreaterThan(300);
  await expect(page.getByTestId("hps-row-greater-heal")).toBeVisible();
  await expect(page.getByTestId("ability-greater-heal-hpm")).toHaveText(/^\d+\.\d\d$/);
  await expect(page.getByTestId("ability-renew-healtick")).toHaveText(/ x 5$/);
  await expect(page.getByTestId("heal-mana")).toContainText("out of mana after");
  await node(page, "Improved Renew").hover(); // talent impact shows HPS for a healing rotation
  await expect(page.getByTestId("impact-prev-hps")).toHaveText(/^ · −\d+\.\d HPS/);
  await page.getByTestId("heal-overheal").fill("0");
  await expect.poll(() => num(page, "hps-total")).toBeCloseTo(hps / 0.8, 0);
  await page.getByTestId("heal-targets").selectOption("5");
  await expect.poll(() => new URL(page.url()).hash).toBe("#v2.priest.60.0.vdgzDQ0LCw.CQMABQA");
  // the link restores the settings
  await page.goto("about:blank");
  await page.goto("./#v2.priest.60.0.vdgzDQ0LCw.CQMABQA");
  await expect(page.getByTestId("heal-overheal")).toHaveValue("0");
  await expect(page.getByTestId("heal-targets")).toHaveValue("5");
  w.check();
});

test("bonus healing and MP5 change the healing and the mana line", async ({ page }) => {
  const w = watchErrors(page);
  await page.goto(`./${HOLY}`);
  const hps = await num(page, "hps-total");
  await page.getByTestId("bonus-healing").fill("300");
  await expect(page.getByTestId("stat-healing")).toContainText("300");
  await expect.poll(() => num(page, "hps-total")).toBeGreaterThan(hps);
  await page.getByTestId("bonus-mp5").fill("500"); // 100 mana per second, also while casting
  await expect(page.getByTestId("heal-mana")).toContainText("100.0 regenerated while casting");
  w.check();
});

test("leveling panel: kills per hour, self-heal between pulls in the link", async ({ page }) => {
  const w = watchErrors(page);
  await page.goto(`./${HOLY}`);
  await expect(page.getByTestId("leveling-table")).toBeHidden();
  await page.getByTestId("leveling-toggle").click();
  await expect(page.getByTestId("leveling-panel")).toContainText(
    "solo damage spells (Shadow Word: Pain, Holy Fire, Mind Blast, Smite)",
  );
  await expect(page.getByTestId("leveling-kph")).toContainText(/\d+\.\d/);
  await expect(page.getByTestId("leveling-eat")).not.toContainText("0.0 s");
  await page.getByTestId("leveling-selfheal").check();
  await expect(page.getByTestId("leveling-selfheal")).toBeChecked();
  await expect(page.getByTestId("leveling-eat")).toContainText("0.0 s");
  await expect(page.getByTestId("leveling-healing")).toContainText("Greater Heal after each kill");
  await expect.poll(() => new URL(page.url()).hash).toBe("#v2.priest.60.0.vdgzDQ0LCw.CQMUAwE");
  await expectNoSeriousA11yIssues(page, "healing and leveling panels");
  w.check();
});

test("simulation reports HPS; compare shows HPS and leveling rows", async ({ page }) => {
  const w = watchErrors(page);
  await page.goto(`./${HOLY}`);
  await page.getByTestId("sim-iterations").fill("50");
  await page.getByTestId("sim-run").click();
  await expect(page.getByTestId("sim-hps")).toHaveText(/^\d+\.\d$/, { timeout: 30_000 });
  await expect(page.getByTestId("sim-hps-ci")).toContainText("analytical");
  await expect(page.getByTestId("sim-dps")).toHaveCount(0); // a pure healing rotation leads with HPS
  await page.getByTestId("compare-pin").click();
  await expect(page.getByTestId("compare-hps-delta")).toHaveText("+0.0");
  await expect(page.getByTestId("compare-leveling-kph")).toBeVisible();
  await page.getByTestId("heal-overheal").fill("50");
  await expect(page.getByTestId("compare-hps-delta")).toHaveText(/^−\d+\.\d$/);
  w.check();
});
