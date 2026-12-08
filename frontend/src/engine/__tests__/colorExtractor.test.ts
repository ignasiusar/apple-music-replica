import { describe, expect, it } from "vitest";
import {
  DEFAULT_PALETTE,
  extractVibrantPaletteFromPixels,
  lerpPalette,
} from "../colorExtractor";

describe("colorExtractor", () => {
  it("filters out muddy grays, blacks, and whites and returns 5 vibrant hex colors", () => {
    // Mix neutral gray/black/white pixels with rich vibrant red & cyan pixels
    const pixels = new Uint8ClampedArray([
      15, 15, 15, 255,       // crushed black -> ignored
      245, 245, 245, 255,    // near white -> ignored
      128, 128, 128, 255,    // gray -> ignored
      250, 45, 72, 255,      // vibrant Apple red
      250, 45, 72, 255,
      30, 180, 245, 255,     // vibrant electric blue
      30, 180, 245, 255,
      190, 40, 230, 255,     // vibrant purple
    ]);

    const palette = extractVibrantPaletteFromPixels(pixels);
    expect(palette).toHaveLength(5);
    for (const hex of palette) {
      expect(hex).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(palette).not.toEqual(DEFAULT_PALETTE);
  });

  it("falls back to DEFAULT_PALETTE when image is purely grayscale", () => {
    const grayPixels = new Uint8ClampedArray([
      100, 100, 100, 255,
      140, 140, 140, 255,
      20, 20, 20, 255,
    ]);
    expect(extractVibrantPaletteFromPixels(grayPixels)).toEqual(DEFAULT_PALETTE);
  });

  it("interpolates cleanly between two palettes", () => {
    const from: [string, string, string, string, string] = [
      "#000000", "#000000", "#000000", "#000000", "#000000",
    ];
    const to: [string, string, string, string, string] = [
      "#ffffff", "#ffffff", "#ffffff", "#ffffff", "#ffffff",
    ];
    const mid = lerpPalette(from, to, 0.5);
    expect(mid[0].toLowerCase()).toBe("#808080");
  });
});
