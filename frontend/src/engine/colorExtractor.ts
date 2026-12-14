import type { PaletteColors } from "../types/music";

export const DEFAULT_PALETTE: PaletteColors = [
  "#FA2D48",
  "#8A2BE2",
  "#FF6B4A",
  "#1E3A8A",
  "#D946EF",
];

interface RGB {
  r: number;
  g: number;
  b: number;
}

interface HSL {
  h: number;
  s: number;
  l: number;
}

export function hexToRgb(hex: string): RGB {
  const clean = hex.replace("#", "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  const num = parseInt(full, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

export function rgbToHex({ r, g, b }: RGB): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
  );
}

export function rgbToHsl({ r, g, b }: RGB): HSL {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;

  if (max === min) {
    return { h: 0, s: 0, l };
  }

  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  switch (max) {
    case rn:
      h = (gn - bn) / d + (gn < bn ? 6 : 0);
      break;
    case gn:
      h = (bn - rn) / d + 2;
      break;
    default:
      h = (rn - gn) / d + 4;
      break;
  }
  return { h: (h / 6) * 360, s, l };
}

export function hslToRgb({ h, s, l }: HSL): RGB {
  const hn = (((h % 360) + 360) % 360) / 360;
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let tn = t;
    if (tn < 0) tn += 1;
    if (tn > 1) tn -= 1;
    if (tn < 1 / 6) return p + (q - p) * 6 * tn;
    if (tn < 1 / 2) return q;
    if (tn < 2 / 3) return p + (q - p) * (2 / 3 - tn) * 6;
    return p;
  };
  return {
    r: Math.round(hue2rgb(hn + 1 / 3) * 255),
    g: Math.round(hue2rgb(hn) * 255),
    b: Math.round(hue2rgb(hn - 1 / 3) * 255),
  };
}

/**
 * Extract 5 faithful dominant & accent colors from album artwork pixels.
 * Preserves the cover's true hue family (even on moody/monochrome covers)
 * while filtering out pure neutral grays, crushed blacks, and blown whites.
 */
export function extractVibrantPaletteFromPixels(
  pixels: Uint8ClampedArray | number[],
): PaletteColors {
  interface Bucket {
    sumR: number;
    sumG: number;
    sumB: number;
    weight: number;
  }

  const buckets = new Map<number, Bucket>();

  for (let i = 0; i < pixels.length; i += 4) {
    const a = pixels[i + 3] ?? 255;
    if (a < 160) continue;

    const rgb = { r: pixels[i], g: pixels[i + 1], b: pixels[i + 2] };
    const hsl = rgbToHsl(rgb);

    // Filter out muddy grays, blacks, and blown whites
    if (hsl.s < 0.18 || hsl.l < 0.09 || hsl.l > 0.91) continue;

    // 24 hue bins (15 deg each) x 3 lightness bands for faithful color clustering
    const hueBin = Math.floor(hsl.h / 15) % 24;
    const lightBin = hsl.l < 0.34 ? 0 : hsl.l < 0.65 ? 1 : 2;
    const key = hueBin * 3 + lightBin;

    // Weight by visual presence (area + moderate saturation preference without erasing dark rich tones)
    const presence = (0.45 + hsl.s * 0.85) * (1 - Math.abs(hsl.l - 0.45) * 0.55);
    const existing = buckets.get(key);
    if (existing) {
      existing.sumR += rgb.r * presence;
      existing.sumG += rgb.g * presence;
      existing.sumB += rgb.b * presence;
      existing.weight += presence;
    } else {
      buckets.set(key, {
        sumR: rgb.r * presence,
        sumG: rgb.g * presence,
        sumB: rgb.b * presence,
        weight: presence,
      });
    }
  }

  if (buckets.size === 0) {
    return DEFAULT_PALETTE;
  }

  const ranked = Array.from(buckets.values()).sort((a, b) => b.weight - a.weight);
  const selected: RGB[] = [];

  for (const bucket of ranked) {
    const avgRgb = {
      r: bucket.sumR / bucket.weight,
      g: bucket.sumG / bucket.weight,
      b: bucket.sumB / bucket.weight,
    };
    const hsl = rgbToHsl(avgRgb);

    // Avoid near-identical colors so all 5 orbs bring real depth from the cover
    const tooClose = selected.some((existing) => {
      const eHsl = rgbToHsl(existing);
      const hueDiff = Math.min(Math.abs(eHsl.h - hsl.h), 360 - Math.abs(eHsl.h - hsl.h));
      const lightDiff = Math.abs(eHsl.l - hsl.l);
      return hueDiff < 18 && lightDiff < 0.14;
    });
    if (tooClose && ranked.length > 5) continue;

    // Gently lift dark/rich colors just enough so they glow behind white text
    const tuned = hslToRgb({
      h: hsl.h,
      s: Math.min(0.92, Math.max(0.28, hsl.s * 1.06)),
      l: Math.min(0.64, Math.max(0.2, hsl.l)),
    });
    selected.push(tuned);
    if (selected.length === 5) break;
  }

  // Derive tonal variations from the cover's own dominant colors rather than unrelated hues
  let idx = 0;
  while (selected.length < 5) {
    const base = selected[idx % selected.length];
    const baseHsl = rgbToHsl(base);
    const tonal = hslToRgb({
      h: (baseHsl.h + (idx % 2 === 0 ? 12 : -12) + 360) % 360,
      s: Math.min(0.9, Math.max(0.32, baseHsl.s * (idx % 2 === 0 ? 1.08 : 0.88))),
      l:
        idx % 2 === 0
          ? Math.max(0.16, baseHsl.l - 0.14)
          : Math.min(0.66, baseHsl.l + 0.14),
    });
    selected.push(tonal);
    idx += 1;
  }

  return selected.slice(0, 5).map(rgbToHex) as PaletteColors;
}

const PALETTE_CACHE_KEY = "appmus_palette_cache_v1";

function loadCachedPalette(url: string): PaletteColors | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(PALETTE_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, PaletteColors>;
    const hit = map[url];
    return Array.isArray(hit) && hit.length === 5 ? (hit as PaletteColors) : null;
  } catch {
    return null;
  }
}

function saveCachedPalette(url: string, pal: PaletteColors): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(PALETTE_CACHE_KEY);
    const map: Record<string, PaletteColors> = raw ? JSON.parse(raw) : {};
    const keys = Object.keys(map);
    if (keys.length > 150) {
      delete map[keys[0]];
    }
    map[url] = pal;
    window.localStorage.setItem(PALETTE_CACHE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota errors
  }
}

/**
 * Load an image URL into a 48x48 offscreen canvas and extract 5 dominant album colors (cached in localStorage).
 */
export async function extractPaletteFromImage(imageUrl: string): Promise<PaletteColors> {
  if (!imageUrl || typeof document === "undefined") {
    return DEFAULT_PALETTE;
  }
  const cached = loadCachedPalette(imageUrl);
  if (cached) return cached;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const size = 48;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          resolve(DEFAULT_PALETTE);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        const pal = extractVibrantPaletteFromPixels(data);
        saveCachedPalette(imageUrl, pal);
        resolve(pal);
      } catch {
        resolve(DEFAULT_PALETTE);
      }
    };
    img.onerror = () => resolve(DEFAULT_PALETTE);
    img.src = imageUrl;
  });
}

/**
 * Smoothly interpolate between two 5-color palettes (t in [0, 1]).
 */
export function lerpPalette(
  from: PaletteColors,
  to: PaletteColors,
  t: number,
): PaletteColors {
  const clamped = Math.max(0, Math.min(1, t));
  return from.map((hex, i) => {
    const a = hexToRgb(hex);
    const b = hexToRgb(to[i] ?? to[0]);
    return rgbToHex({
      r: a.r + (b.r - a.r) * clamped,
      g: a.g + (b.g - a.g) * clamped,
      b: a.b + (b.b - a.b) * clamped,
    });
  }) as PaletteColors;
}

export function paletteToNormalizedFloats(palette: PaletteColors): number[] {
  const out: number[] = [];
  for (const hex of palette) {
    const { r, g, b } = hexToRgb(hex);
    out.push(r / 255, g / 255, b / 255);
  }
  return out;
}
