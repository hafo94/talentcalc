/** Launch polish (L35/L36): GitHub issue links, prefilled with the build link and the data build. Pure. */
export const ISSUES_NEW_URL = "https://github.com/hafo94/talentcalc/issues/new";

/** GitHub rejects very long URLs; stay well under 8 KB. */
export const MAX_URL_LENGTH = 6000;

export interface ReportInput {
  title: string;
  body: string;
}

/** `issues/new?title=..&body=..`; the body is cut (with a marker) until the whole URL is shorter than `max`. */
export function issueUrl({ title, body }: ReportInput, max = MAX_URL_LENGTH): string {
  const make = (b: string) =>
    `${ISSUES_NEW_URL}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(b)}`;
  let url = make(body);
  if (url.length < max) return url;
  const marker = "\n[truncated]";
  let lo = 0;
  let hi = body.length;
  // Longest prefix that fits (encoded length grows monotonically with the prefix).
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (make(body.slice(0, mid) + marker).length < max) lo = mid;
    else hi = mid - 1;
  }
  url = make(body.slice(0, lo) + marker);
  return url;
}

/** The "wrong number" report: build link, data build and empty fields for what the calculator and the game show. */
export function wrongNumberReport(pageUrl: string, dataBuild: string): ReportInput {
  return {
    title: "Wrong number: ",
    body: [
      `**Build link:** ${pageUrl}`,
      `**Data build:** ${dataBuild}`,
      "",
      "**What the calculator shows:**",
      "",
      "**What the game shows:**",
      "",
      "**Screenshot (drag an image here):**",
      "",
    ].join("\n"),
  };
}

/** A crash report: the error message and the start of the stack, plus the build link and data build. */
export function crashReport(error: unknown, pageUrl: string, dataBuild: string, where: string): ReportInput {
  const err = error instanceof Error ? error : new Error(String(error));
  const stack = (err.stack ?? "").split("\n").slice(0, 12).join("\n");
  return {
    title: `Crash in ${where}: ${err.message}`.slice(0, 120),
    // The long build link goes last: if the URL has to be cut, the data build and the error survive.
    body: [
      `**Data build:** ${dataBuild}`,
      `**Where:** ${where}`,
      "",
      "**Error:**",
      "```",
      `${err.name}: ${err.message}`,
      stack,
      "```",
      "",
      "**What I did before it broke:**",
      "",
      `**Build link:** ${pageUrl}`,
    ].join("\n"),
  };
}
