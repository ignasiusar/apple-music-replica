import { describe, expect, it } from "vitest";
import { EQ_FREQUENCIES, EQ_PRESETS, resolveTargetQualityTier } from "../dspPresets";

describe("dspPresets", () => {
  it("defines 10 parametric EQ bands and matching preset lengths", () => {
    expect(EQ_FREQUENCIES).toHaveLength(10);
    for (const values of Object.values(EQ_PRESETS)) {
      expect(values).toHaveLength(10);
    }
  });

  it("respects explicit stream quality mode overrides", () => {
    expect(resolveTargetQualityTier("high")).toBe("high");
    expect(resolveTargetQualityTier("medium")).toBe("medium");
    expect(resolveTargetQualityTier("saver")).toBe("saver");
    expect(resolveTargetQualityTier("auto")).toBe("high");
  });
});
