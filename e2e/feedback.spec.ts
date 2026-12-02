import { expect, test } from "@playwright/test";
import { GOLDEN, blockRemoteImages, watchErrors } from "./helpers";
import { expectNoSeriousA11yIssues } from "./a11y";

test.beforeEach(async ({ page }) => {
  await blockRemoteImages(page);
});

const issueParams = (href: string) => {
  const u = new URL(href);
  return {
    path: u.origin + u.pathname,
    title: u.searchParams.get("title"),
    body: u.searchParams.get("body") ?? "",
  };
};

test("beta notice links to a prefilled issue and is dismissible with the keyboard (remembered)", async ({
  page,
}) => {
  const w = watchErrors(page);
  await page.goto(`./${GOLDEN}`);
  const notice = page.getByTestId("beta-notice");
  await expect(notice).toContainText("Beta: many numbers are not yet confirmed in game.");
  await expectNoSeriousA11yIssues(page, "beta notice");

  const link = page.getByTestId("beta-report");
  await link.focus();
  const p = issueParams((await link.getAttribute("href"))!);
  expect(p.path).toBe("https://github.com/hafo94/talentcalc/issues/new");
  expect(p.body).toContain(GOLDEN);
  expect(p.body).toMatch(/Data build:\*\* 1\.60\.1\.\d+/);

  await page.getByRole("button", { name: "Dismiss the beta notice" }).focus();
  await page.keyboard.press("Enter");
  await expect(notice).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("data-build")).toBeVisible();
  await expect(page.getByTestId("beta-notice")).toHaveCount(0);

  const footer = page.getByTestId("footer-report");
  await footer.hover();
  expect(issueParams((await footer.getAttribute("href"))!).body).toContain(GOLDEN);
  w.check();
});

test("the notice works without storage", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, "localStorage", {
      get() {
        throw new Error("blocked");
      },
    });
  });
  await page.goto("./");
  await expect(page.getByTestId("beta-notice")).toBeVisible();
  await page.getByRole("button", { name: "Dismiss the beta notice" }).click();
  await expect(page.getByTestId("beta-notice")).toHaveCount(0);
});

test("a crash in one panel shows a fallback there and leaves the rest working", async ({ page }) => {
  await page.goto(`./?__crash=stats${GOLDEN}`);
  const crash = page.getByTestId("crash-stats");
  await expect(crash).toBeVisible();
  await expect(crash).toContainText("Something went wrong in the Stats panel.");
  await expect(crash.locator("details")).toContainText("Test crash in stats");
  await expect(page.getByTestId("tree-0")).toBeVisible();
  await expect(page.getByTestId("crash-app")).toHaveCount(0);
  await expectNoSeriousA11yIssues(page, "panel crash");

  const report = page.getByTestId("crash-report-stats");
  await report.focus();
  const p = issueParams((await report.getAttribute("href"))!);
  expect(p.title).toContain("Test crash in stats");
  expect(p.body).toContain("Test crash in stats");
  expect((await report.getAttribute("href"))!.length).toBeLessThan(6000);

  await crash.getByRole("button", { name: "Reset this build" }).click();
  await expect(page.getByTestId("crash-stats")).toHaveCount(0);
  await expect(page.getByText("Choose a class to start.")).toBeVisible();
  expect(page.url()).not.toContain("#");
  expect(page.url()).not.toContain("__crash");
});

test("a crash of the whole app shows the fallback with a reset", async ({ page }) => {
  await page.goto(`./?__crash=app${GOLDEN}`);
  const crash = page.getByTestId("crash-app");
  await expect(crash).toContainText("Something went wrong in the app.");
  await expectNoSeriousA11yIssues(page, "app crash");
  await crash.getByRole("button", { name: "Reset this build" }).click();
  await expect(page.getByText("Choose a class to start.")).toBeVisible();
});

test("favicon and social preview assets resolve under the base path", async ({ page }) => {
  await page.goto("./");
  const href = (sel: string) => page.locator(sel).first().getAttribute("href");
  for (const sel of [
    'link[rel="icon"][type="image/svg+xml"]',
    'link[rel="icon"][sizes="32x32"]',
    'link[rel="apple-touch-icon"]',
  ]) {
    const url = new URL((await href(sel))!, page.url()).href;
    expect(url).toContain("/talentcalc/");
    expect((await page.request.get(url)).status(), sel).toBe(200);
  }
  const meta = (p: string) => page.locator(`meta[property="${p}"]`).getAttribute("content");
  expect(await meta("og:image")).toBe("https://hafo94.github.io/talentcalc/og.png");
  expect(await meta("og:url")).toBe("https://hafo94.github.io/talentcalc/");
  expect(await meta("og:title")).toBe("WoW Forever Talent Calculator");
  expect((await page.request.get("./og.png")).status()).toBe(200);
});
