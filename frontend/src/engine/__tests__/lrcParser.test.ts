import { describe, expect, it } from "vitest";
import {
  findActiveLyricIndex,
  getSeekTimeForLyric,
  parseLrc,
  parseTimestamp,
} from "../lrcParser";

describe("lrcParser", () => {
  it("parses mm:ss.xx and mm:ss.xxx timestamps accurately", () => {
    expect(parseTimestamp("01", "23", "45")).toBeCloseTo(83.45, 3);
    expect(parseTimestamp("00", "05", "125")).toBeCloseTo(5.125, 3);
  });

  it("inserts >5s intro and mid-song instrumental interlude nodes", () => {
    const lrc = [
      "[00:08.00] First line starts after 8 seconds",
      "[00:12.00] Second line quickly follows",
      "[00:26.00] Third line after a 14 second instrumental break",
    ].join("\n");

    const nodes = parseLrc(lrc, 60);
    expect(nodes[0].type).toBe("interlude");
    expect(nodes[0].startTime).toBe(0);
    expect(nodes.some((n) => n.id.startsWith("interlude-gap-") && n.type === "interlude")).toBe(true);
  });

  it("finds active line index and computes tap-to-seek pre-roll (-0.15s)", () => {
    const lrc = [
      "[00:02.00] Line one",
      "[00:06.50] Line two",
    ].join("\n");
    const nodes = parseLrc(lrc, 30);

    expect(findActiveLyricIndex(nodes, 1.0)).toBe(-1);
    expect(findActiveLyricIndex(nodes, 3.0)).toBe(0);
    expect(findActiveLyricIndex(nodes, 6.6)).toBe(1);

    expect(getSeekTimeForLyric(nodes[1])).toBeCloseTo(6.35, 3);
    expect(getSeekTimeForLyric({ ...nodes[0], startTime: 0.05 })).toBe(0);
  });

  it("parses enhanced word-level timestamps when provided", () => {
    const lrc = "[00:04.00] <00:04.00>Hello <00:04.80>world";
    const nodes = parseLrc(lrc, 20);
    expect(nodes).toHaveLength(1);
    expect(nodes[0].words.map((w) => w.text)).toEqual(["Hello", "world"]);
    expect(nodes[0].words[1].startTime).toBeCloseTo(4.8, 2);
  });
});
