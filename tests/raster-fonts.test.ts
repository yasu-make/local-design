import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { DEFAULTS } from "../src/constants.js";
import { rasterizeSvg } from "../src/core/png.js";

function inkPixels(png: Buffer): number {
  const { data } = PNG.sync.read(png);
  let count = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 0) count++;
  return count;
}

const TEXT = `<text x="2" y="30" font-family="sans-serif" font-size="28" fill="#000">Hi</text>`;

describe("rasterizeSvg font loading", () => {
  it("draws a <text> element", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="40">${TEXT}</svg>`;
    expect(inkPixels(rasterizeSvg(svg))).toBeGreaterThan(20);
  });

  it.each([DEFAULTS.fontFamily, "sans-serif"])("draws weight 800 bolder than 400 with the bundled Inter (%s)", (family) => {
    const ink = (weight: number) =>
      inkPixels(
        rasterizeSvg(
          `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="80"><text x="4" y="64" font-family="${family}" font-size="64" font-weight="${weight}" fill="#000">GO</text></svg>`,
        ),
      );
    expect(ink(800)).toBeGreaterThan(ink(400) * 1.3);
  });
});
