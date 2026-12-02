import { describe, expect, it } from "vitest";
import { classesFile } from "@/data";
import { MIN_TEXT_CONTRAST, TEXT_BG, contrast, readableOnDark } from "./classColor";

describe("class color as text", () => {
  it("every class color is readable on the darkest-to-lightest panel after readableOnDark", () => {
    for (const c of classesFile.classes) {
      const text = readableOnDark(c.color);
      for (const bg of ["#0b0b0f", "#15151c", TEXT_BG]) {
        expect(contrast(text, bg), `${c.name} on ${bg}`).toBeGreaterThanOrEqual(MIN_TEXT_CONTRAST);
      }
    }
  });
  it("keeps passing colors and lightens the Shaman blue", () => {
    expect(readableOnDark("#c69b6d")).toBe("#c69b6d");
    expect(readableOnDark("#0070dd")).not.toBe("#0070dd");
    expect(contrast("#0070dd", TEXT_BG)).toBeLessThan(MIN_TEXT_CONTRAST);
  });
});
