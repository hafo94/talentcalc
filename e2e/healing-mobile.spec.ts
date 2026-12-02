import { expect, test } from "@playwright/test";
import { expectNoSeriousA11yIssues } from "./a11y";
import { blockRemoteImages } from "./helpers";

test("mobile: the Damage tab holds the Healing and Leveling panels", async ({ page }) => {
  await blockRemoteImages(page);
  await page.goto("./#v1.priest.60.0.vdgzDQ0LCw");
  await page.getByRole("tab", { name: "Damage" }).click();
  await expect(page.getByTestId("healing-panel")).toBeVisible();
  await expect(page.getByTestId("hps-total")).toHaveText(/^\d+\.\d$/);
  await page.getByTestId("leveling-toggle").click();
  await expect(page.getByTestId("leveling-kph")).toBeVisible();
  expect(await page.evaluate<number>("document.documentElement.scrollWidth")).toBeLessThanOrEqual(393);
  await expectNoSeriousA11yIssues(page, "mobile healing");
});
