import { describe, expect, it } from "vitest";
import { MAX_URL_LENGTH, crashReport, issueUrl, wrongNumberReport } from "./report";

describe("issue links", () => {
  it("prefills the title and the body with the build link and the data build, URL-encoded", () => {
    const url = issueUrl(wrongNumberReport("https://x.test/talentcalc/#v1.mage.60.0.abc", "1.60.1.71139"));
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://github.com/hafo94/talentcalc/issues/new");
    const body = u.searchParams.get("body")!;
    expect(body).toContain("https://x.test/talentcalc/#v1.mage.60.0.abc");
    expect(body).toContain("1.60.1.71139");
    expect(url).not.toContain("#v1");
  });

  it("truncates a huge crash report to a URL below 6000 characters and keeps the message", () => {
    const err = new Error("boom ".repeat(50));
    err.stack = Array.from({ length: 2000 }, (_, i) => `    at frame${i} (file.js:${i}:1)`).join("\n");
    const input = crashReport(
      err,
      "https://x.test/talentcalc/#" + "a".repeat(5000),
      "1.60.1.71139",
      "the app",
    );
    const url = issueUrl(input);
    expect(url.length).toBeLessThan(MAX_URL_LENGTH);
    expect(new URL(url).searchParams.get("body")).toContain("[truncated]");
    expect(new URL(url).searchParams.get("title")).toContain("boom");
  });

  it("leaves a short report untouched", () => {
    const url = issueUrl({ title: "t", body: "short" });
    expect(new URL(url).searchParams.get("body")).toBe("short");
  });
});
