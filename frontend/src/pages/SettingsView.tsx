import React, { useState } from "react";
import { Flame, Infinity as InfinityIcon, Monitor, Moon, RotateCcw, Sliders, Sparkles, Sun, Trash2, Tv, Waves, Wifi } from "lucide-react";
import { usePlayer } from "../context/PlayerContext";
import { PageHeader } from "../components/common/PageHeader";
import { EQ_LABELS, EQ_PRESETS, EQ_PRESET_LIST } from "../engine/dspPresets";
import { getTopArtists } from "../engine/tasteEngine";
import type { EqPresetName, StreamQualityMode } from "../types/music";
import type { UiModePreference } from "../utils/device";

const QUALITY_OPTIONS: Array<{ id: StreamQualityMode; label: string; desc: string }> = [
  { id: "auto", label: "Auto", desc: "Adapts on weak signal" },
  { id: "high", label: "High Quality", desc: "Opus / AAC Best" },
  { id: "medium", label: "Standard", desc: "AAC 128 kbps" },
  { id: "saver", label: "Data Saver", desc: "Opus 48–64 kbps" },
];

export const SettingsView: React.FC = () => {
  const {
    theme,
    toggleTheme,
    uiMode,
    setUiMode,
    autoplayEnabled,
    setAutoplayEnabled,
    lavaLampEnabled,
    setLavaLampEnabled,
    dspSettings,
    updateDspSettings,
    activeStreamInfo,
    tasteProfile,
    resetTasteProfile,
    recommendationMetrics,
  } = usePlayer();
  const [historyCleared, setHistoryCleared] = useState(false);
  const topArtists = getTopArtists(tasteProfile, 5);

  const handlePresetChange = (preset: EqPresetName) => {
    if (preset === "Custom") {
      updateDspSettings({ preset: "Custom" });
      return;
    }
    updateDspSettings({
      preset,
      bands: [...EQ_PRESETS[preset]],
    });
  };

  const handleBandChange = (index: number, dbValue: number) => {
    const nextBands = [...dspSettings.bands];
    nextBands[index] = dbValue;
    updateDspSettings({
      preset: "Custom",
      bands: nextBands,
    });
  };

  const handleClearSearchHistory = () => {
    try {
      window.localStorage.removeItem("appmus_recent_searches_v2");
      setHistoryCleared(true);
    } catch {
      // Ignore
    }
  };

  return (
    <div className="max-w-3xl space-y-8 pb-6">
      <PageHeader
        title="Settings"
        subtitle="Audio quality, equalizer, playback, TV mode, and appearance preferences."
      />

      {/* Appearance & Display Mode */}
      <section className="rounded-2xl bg-zinc-100/90 dark:bg-[#1C1C1E] border border-black/5 dark:border-white/[0.08] divide-y divide-black/5 dark:divide-white/[0.08]">
        <div className="p-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-zinc-200 dark:bg-white/10 flex items-center justify-center">
              {theme === "dark" ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
            </div>
            <div>
              <p className="text-sm font-semibold">Appearance</p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Currently using {theme === "dark" ? "Dark" : "Light"} Mode
              </p>
            </div>
          </div>
          <button
            type="button"
            data-focusable="true"
            onClick={toggleTheme}
            className="px-4 py-1.5 rounded-full bg-zinc-900 text-white dark:bg-white dark:text-black text-xs font-semibold hover:opacity-90 transition"
          >
            Switch to {theme === "dark" ? "Light" : "Dark"}
          </button>
        </div>

        <div className="p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-zinc-200 dark:bg-white/10 flex items-center justify-center">
              {uiMode === "tv" ? <Tv className="w-4 h-4" /> : <Monitor className="w-4 h-4" />}
            </div>
            <div>
              <p className="text-sm font-semibold">Display Mode (Web TV / Mobile)</p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Choose Auto detection, Mobile/Desktop, or 10-foot TV D-pad UI.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {(["auto", "mobile", "tv"] as UiModePreference[]).map((mode) => (
              <button
                key={mode}
                type="button"
                data-focusable="true"
                onClick={() => setUiMode(mode)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold capitalize transition ${
                  uiMode === mode
                    ? "bg-[#FA243C] dark:bg-[#FA2D48] text-white"
                    : "bg-black/5 dark:bg-white/10 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        <div className="p-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-zinc-200 dark:bg-white/10 flex items-center justify-center">
              <InfinityIcon className="w-4 h-4" />
            </div>
            <div>
              <p className="text-sm font-semibold">Autoplay Similar Tracks</p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Automatically queue matching songs when your queue runs low.
              </p>
            </div>
          </div>
          <button
            type="button"
            data-focusable="true"
            onClick={() => setAutoplayEnabled(!autoplayEnabled)}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold transition ${
              autoplayEnabled
                ? "bg-[#FA243C] dark:bg-[#FA2D48] text-white"
                : "bg-black/5 dark:bg-white/10 text-zinc-600 dark:text-zinc-300"
            }`}
          >
            {autoplayEnabled ? "On" : "Off"}
          </button>
        </div>

        <div className="p-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-zinc-200 dark:bg-white/10 flex items-center justify-center">
              <Flame className="w-4 h-4" />
            </div>
            <div>
              <p className="text-sm font-semibold">Now Playing Lava Lamp</p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Animated WebGL background (disable on low-power devices).
              </p>
            </div>
          </div>
          <button
            type="button"
            data-focusable="true"
            onClick={() => setLavaLampEnabled(!lavaLampEnabled)}
            className={`px-4 py-1.5 rounded-full text-xs font-semibold transition ${
              lavaLampEnabled
                ? "bg-[#FA243C] dark:bg-[#FA2D48] text-white"
                : "bg-black/5 dark:bg-white/10 text-zinc-600 dark:text-zinc-300"
            }`}
          >
            {lavaLampEnabled ? "On" : "Off"}
          </button>
        </div>
      </section>

      {/* Streaming Quality & Auto-Fallback */}
      <section className="rounded-2xl bg-zinc-100/90 dark:bg-[#1C1C1E] border border-black/5 dark:border-white/[0.08] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Wifi className="w-4 h-4 text-[#FA243C] dark:text-[#FA2D48]" />
            <h2 className="text-sm font-bold sf-display">Audio Quality &amp; Network Fallback</h2>
          </div>
          {activeStreamInfo && (
            <span className="text-[11px] font-medium px-2.5 py-0.5 rounded-full bg-black/5 dark:bg-white/10 text-zinc-600 dark:text-zinc-300">
              Active: {activeStreamInfo.codec} · {activeStreamInfo.abrKbps} kbps
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {QUALITY_OPTIONS.map((opt) => {
            const active = dspSettings.qualityMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => updateDspSettings({ qualityMode: opt.id })}
                className={`rounded-xl p-3 text-left border transition ${
                  active
                    ? "bg-[#FA243C]/12 dark:bg-[#FA2D48]/20 border-[#FA243C] dark:border-[#FA2D48]"
                    : "bg-white/60 dark:bg-white/[0.04] border-black/5 dark:border-white/10 hover:bg-white dark:hover:bg-white/[0.08]"
                }`}
              >
                <p className="text-xs font-semibold">{opt.label}</p>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5">
                  {opt.desc}
                </p>
              </button>
            );
          })}
        </div>

        {/* Crossfade */}
        <div className="pt-2 border-t border-black/5 dark:border-white/[0.08] space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold">Gapless / Crossfade</span>
            <span className="tabular-nums text-zinc-500 dark:text-zinc-400">
              {dspSettings.crossfadeSeconds === 0
                ? "Gapless (0s)"
                : `${dspSettings.crossfadeSeconds} seconds`}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={12}
            step={1}
            value={dspSettings.crossfadeSeconds}
            onChange={(e) =>
              updateDspSettings({ crossfadeSeconds: Number(e.target.value) })
            }
            aria-label="Crossfade seconds"
            className="w-full h-1.5 accent-[#FA2D48] cursor-pointer rounded-full bg-zinc-300 dark:bg-white/15"
          />
        </div>
      </section>

      {/* Sound Enhancer & Spatial Audio */}
      <section className="rounded-2xl bg-zinc-100/90 dark:bg-[#1C1C1E] border border-black/5 dark:border-white/[0.08] divide-y divide-black/5 dark:divide-white/[0.08]">
        <div className="p-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <p className="text-sm font-semibold">Clarity Enhancer</p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Subtle +2.4dB harmonic air shelf above 12kHz
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={dspSettings.clarityEnabled}
            onClick={() =>
              updateDspSettings({ clarityEnabled: !dspSettings.clarityEnabled })
            }
            className={`w-12 h-7 rounded-full p-1 transition-colors ${
              dspSettings.clarityEnabled ? "bg-[#34C759]" : "bg-zinc-300 dark:bg-zinc-700"
            }`}
          >
            <span
              className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                dspSettings.clarityEnabled ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>

        <div className="p-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/15 text-cyan-500 flex items-center justify-center">
              <Waves className="w-4 h-4" />
            </div>
            <div>
              <p className="text-sm font-semibold">Spatial Headstage</p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Binaural stereo crossfeed &amp; room impulse simulation
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={dspSettings.spatialEnabled}
            onClick={() =>
              updateDspSettings({ spatialEnabled: !dspSettings.spatialEnabled })
            }
            className={`w-12 h-7 rounded-full p-1 transition-colors ${
              dspSettings.spatialEnabled ? "bg-[#34C759]" : "bg-zinc-300 dark:bg-zinc-700"
            }`}
          >
            <span
              className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${
                dspSettings.spatialEnabled ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>
      </section>

      {/* 10-Band Parametric Equalizer */}
      <section className="rounded-2xl bg-zinc-100/90 dark:bg-[#1C1C1E] border border-black/5 dark:border-white/[0.08] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-4 h-4 text-[#FA243C] dark:text-[#FA2D48]" />
            <h2 className="text-sm font-bold sf-display">10-Band Equalizer</h2>
          </div>

          <div className="flex items-center gap-2">
            <select
              value={dspSettings.preset}
              onChange={(e) => handlePresetChange(e.target.value as EqPresetName)}
              aria-label="Equalizer Preset"
              className="bg-white dark:bg-zinc-900 border border-black/10 dark:border-white/15 rounded-lg px-3 py-1.5 text-xs font-medium focus:outline-none"
            >
              {EQ_PRESET_LIST.map((preset) => (
                <option key={preset} value={preset}>
                  {preset}
                </option>
              ))}
              {dspSettings.preset === "Custom" && <option value="Custom">Custom</option>}
            </select>

            <button
              type="button"
              onClick={() => handlePresetChange("Flat")}
              aria-label="Reset Equalizer to Flat"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-black/5 dark:bg-white/10 text-xs font-medium hover:opacity-80 transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          </div>
        </div>

        <div className="overflow-x-auto no-scrollbar rounded-xl bg-white/70 dark:bg-black/25 border border-black/5 dark:border-white/[0.06]">
          <div className="grid grid-cols-10 gap-1.5 pt-2 pb-1 px-2 min-w-[440px]">
            {EQ_LABELS.map((label, idx) => {
              const db = dspSettings.bands[idx] ?? 0;
              return (
                <div key={label} className="flex flex-col items-center gap-1.5 py-2">
                  <span className="text-[10px] tabular-nums text-zinc-500 dark:text-zinc-400">
                    {db > 0 ? `+${db.toFixed(0)}` : db.toFixed(0)}
                  </span>
                  <div className="w-7 h-28 flex items-center justify-center overflow-hidden">
                    <input
                      type="range"
                      min={-12}
                      max={12}
                      step={0.5}
                      value={db}
                      onChange={(e) => handleBandChange(idx, Number(e.target.value))}
                      aria-label={`${label} Hz EQ band`}
                      className="w-24 -rotate-90 accent-[#FA2D48] cursor-pointer shrink-0"
                    />
                  </div>
                  <span className="text-[10px] font-medium text-zinc-500 dark:text-zinc-400">
                    {label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Search History & Taste Profile */}
      <section className="rounded-2xl bg-zinc-100/90 dark:bg-[#1C1C1E] border border-black/5 dark:border-white/[0.08] divide-y divide-black/5 dark:divide-white/[0.08]">
        <div className="p-5 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold">Search History</p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {historyCleared
                ? "Search history cleared."
                : "Clear saved search terms, artists, and tracks."}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClearSearchHistory}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#FA243C]/15 text-[#FA243C] dark:text-[#FA2D48] text-xs font-semibold hover:bg-[#FA243C]/25 transition"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Clear History</span>
          </button>
        </div>

        <div className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-sm font-semibold">Taste &amp; Recommendation Algorithm</p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {topArtists.length > 0
                  ? `Top artists: ${topArtists.map((a) => a.name).join(", ")}`
                  : "Play or favorite tracks to personalize Home recommendations."}
              </p>
            </div>
            <button
              type="button"
              data-focusable="true"
              onClick={resetTasteProfile}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-black/5 dark:bg-white/10 text-xs font-semibold hover:opacity-80 transition"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Taste</span>
            </button>
          </div>

          {recommendationMetrics.autoplayCount > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2">
              <div className="rounded-xl bg-black/5 dark:bg-white/[0.04] p-2.5">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Genre Continuity</p>
                <p className="text-sm font-bold tabular-nums">{recommendationMetrics.genreContinuityPct.toFixed(0)}%</p>
              </div>
              <div className="rounded-xl bg-black/5 dark:bg-white/[0.04] p-2.5">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Early Skip Rate</p>
                <p className="text-sm font-bold tabular-nums">{recommendationMetrics.earlySkipRatePct.toFixed(0)}%</p>
              </div>
              <div className="rounded-xl bg-black/5 dark:bg-white/[0.04] p-2.5">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Repeat Rate</p>
                <p className="text-sm font-bold tabular-nums">{recommendationMetrics.repeatRatePct.toFixed(0)}%</p>
              </div>
              <div className="rounded-xl bg-black/5 dark:bg-white/[0.04] p-2.5">
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Avg Autoplay Streak</p>
                <p className="text-sm font-bold tabular-nums">{recommendationMetrics.avgAutoplayStreak.toFixed(1)}</p>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
