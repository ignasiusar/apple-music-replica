import type { EqPresetName, StreamQualityMode, StreamTierName } from "../types/music";

export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;

export const EQ_LABELS = ["32", "64", "125", "250", "500", "1K", "2K", "4K", "8K", "16K"] as const;

export const EQ_PRESETS: Record<Exclude<EqPresetName, "Custom">, number[]> = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  Acoustic: [4.5, 4, 3.5, 1, 2, 1.5, 3, 3.5, 3, 2],
  "Bass Booster": [6, 5.5, 4.5, 2.5, 1, 0, 0, 0, 0, 0],
  Classical: [4, 3.5, 2.5, 1.5, -1, -1, 0, 2, 3, 3.5],
  Electronic: [4.5, 4, 1.5, 0, -2, 1.5, 1, 2, 4, 4.5],
  "Hip-Hop": [5, 4.5, 2, 3, -1, -1, 1.5, -1, 2, 3],
  Jazz: [3.5, 2.5, 1, 2, -1.5, -1.5, 0, 1.5, 2.5, 3.5],
  Lounge: [-2.5, -1.5, 0, 1.5, 3.5, 2.5, 0, -1, 1.5, 1],
  Piano: [3, 2, 0, 2.5, 3, 1.5, 3, 4, 2.5, 3],
  "R&B": [3, 6, 4.5, 1, -2, -1.5, 2, 2.5, 2, 3],
  Rock: [4.5, 3.5, 2.5, 1, -1, -1, 1, 2.5, 3.5, 4],
  "Vocal Booster": [-1.5, -2, -2, 1, 3.5, 4.5, 4, 2.5, 0.5, -1],
};

export const EQ_PRESET_LIST = Object.keys(EQ_PRESETS) as Array<Exclude<EqPresetName, "Custom">>;

interface NavigatorWithConnection extends Navigator {
  connection?: {
    effectiveType?: string;
    downlink?: number;
    saveData?: boolean;
  };
}

/**
 * Determine initial stream quality tier from user setting or Network Information API.
 */
export function resolveTargetQualityTier(mode: StreamQualityMode): StreamTierName {
  if (mode !== "auto") return mode;
  if (typeof navigator === "undefined") return "high";

  const conn = (navigator as NavigatorWithConnection).connection;
  if (!conn) return "high";
  if (conn.saveData) return "saver";

  const eff = (conn.effectiveType || "").toLowerCase();
  const downlink = conn.downlink ?? 10;

  if (eff === "slow-2g" || eff === "2g" || downlink < 0.7) {
    return "saver";
  }
  if (eff === "3g" || downlink < 2.0) {
    return "medium";
  }
  return "high";
}
