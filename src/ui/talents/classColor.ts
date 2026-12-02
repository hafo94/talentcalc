/** WCAG relative luminance of a #rrggbb color. */
function luminance(hex: string): number {
  const v = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]!;
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** Lightest background a class name sits on (--field-bg, tokens.css); the worst case for light text. */
export const TEXT_BG = "#1d1b16";
export const MIN_TEXT_CONTRAST = 4.5; // WCAG AA

/**
 * Class colors are tints for borders and icons; as text on the dark panels the Shaman blue (#0070dd) is only 3.6:1.
 * Mix the color toward white in 2% steps until it reaches AA contrast. Colors that already pass are returned unchanged.
 */
export function readableOnDark(hex: string, bg: string = TEXT_BG): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  for (let t = 0; t <= 1; t += 0.02) {
    const c =
      "#" +
      [1, 3, 5]
        .map((i) => {
          const x = parseInt(hex.slice(i, i + 2), 16);
          return Math.round(x + (255 - x) * t)
            .toString(16)
            .padStart(2, "0");
        })
        .join("");
    if (contrast(c, bg) >= MIN_TEXT_CONTRAST) return t === 0 ? hex.toLowerCase() : c;
  }
  return "#ffffff";
}
