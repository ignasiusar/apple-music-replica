import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Minus, Plus, RotateCcw, Sparkles } from "lucide-react";
import { usePlaybackTime } from "../../context/PlayerContext";
import { audioEngine } from "../../engine/audioEngine";
import { findActiveLyricIndex, getSeekTimeForLyric } from "../../engine/lrcParser";
import type { LyricNode, LyricsResponse } from "../../types/music";
import { Skeleton } from "../common/Skeleton";

interface SyncedLyricsProps {
  nodes: LyricNode[];
  lyricsMeta: LyricsResponse | null;
  loading: boolean;
  isPlaying: boolean;
  onSeek: (seconds: number) => void;
}

const InterludeDots: React.FC<{ active: boolean; beatPulse: number }> = ({
  active,
  beatPulse,
}) => (
  <div className="flex items-center gap-2.5 py-2" aria-label="Instrumental interlude">
    {[0, 1, 2].map((dotIdx) => {
      const scale = active ? 0.92 + beatPulse * 0.42 * (1 - dotIdx * 0.12) : 0.85;
      const opacity = active ? 0.6 + beatPulse * 0.4 : 0.35;
      return (
        <span
          key={dotIdx}
          style={{ transform: `scale(${scale})`, opacity }}
          className="w-2.5 h-2.5 rounded-full bg-white inline-block shadow-[0_0_12px_rgba(255,255,255,0.65)] transition-transform duration-100"
        />
      );
    })}
  </div>
);

export const SyncedLyrics: React.FC<SyncedLyricsProps> = ({
  nodes,
  lyricsMeta,
  loading,
  isPlaying,
  onSeek,
}) => {
  const { currentTime: contextTime } = usePlaybackTime();
  const [liveTime, setLiveTime] = useState(contextTime);
  const [beatEnergy, setBeatEnergy] = useState(0);
  const [syncOffset, setSyncOffset] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const lineRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [manualOverride, setManualOverride] = useState(false);

  useEffect(() => {
    setLiveTime(contextTime);
  }, [contextTime]);

  // 60fps clock + FFT tempo energy polling for lively typewriter / pop-up lyric motion
  useEffect(() => {
    if (!isPlaying) {
      setBeatEnergy(0);
      return;
    }
    let raf = 0;
    const syncFrame = () => {
      setLiveTime(audioEngine.getCurrentTime());
      const { bassEnergy, vocalEnergy } = audioEngine.getFrequencyMetrics();
      setBeatEnergy(Math.min(1, bassEnergy * 0.7 + vocalEnergy * 0.35));
      raf = requestAnimationFrame(syncFrame);
    };
    raf = requestAnimationFrame(syncFrame);
    return () => cancelAnimationFrame(raf);
  }, [isPlaying]);

  const effectiveTime = Math.max(0, liveTime + syncOffset);

  const activeIndex = useMemo(
    () => findActiveLyricIndex(nodes, effectiveTime),
    [nodes, effectiveTime],
  );

  const scrollToActive = useCallback(() => {
    if (activeIndex < 0 || !containerRef.current) return;
    const activeNode = nodes[activeIndex];
    const el = lineRefs.current.get(activeNode.id);
    if (!el) return;

    const container = containerRef.current;
    const targetTop =
      el.offsetTop - container.clientHeight * 0.35 + el.clientHeight * 0.5;
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: "smooth",
    });
  }, [activeIndex, nodes]);

  useEffect(() => {
    setManualOverride(false);
    setSyncOffset(0);
    if (containerRef.current) {
      containerRef.current.scrollTo({ top: 0 });
    }
  }, [nodes]);

  useEffect(() => {
    if (!manualOverride) {
      scrollToActive();
    }
  }, [activeIndex, manualOverride, scrollToActive]);

  const handleUserScrollIntent = () => {
    if (!manualOverride) {
      setManualOverride(true);
    }
  };

  const handleResumeSync = () => {
    setManualOverride(false);
    requestAnimationFrame(() => scrollToActive());
  };

  if (loading) {
    return (
      <div className="h-full flex flex-col justify-center gap-5 px-4 sm:px-8">
        {[0.68, 0.86, 0.54, 0.78, 0.6].map((w, idx) => (
          <Skeleton
            key={idx}
            className="h-7 rounded-xl !bg-white/15"
            style={{ width: `${Math.round(w * 100)}%` }}
          />
        ))}
      </div>
    );
  }

  if (lyricsMeta?.instrumental) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center px-6">
        <InterludeDots active={isPlaying} beatPulse={beatEnergy} />
        <p className="mt-4 text-lg font-semibold text-white/80">Instrumental Track</p>
      </div>
    );
  }

  if (nodes.length === 0 && lyricsMeta?.plainLyrics) {
    return (
      <div className="h-full overflow-y-auto no-scrollbar px-4 sm:px-8 py-10 space-y-4">
        <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 text-xs font-medium text-white/75 mb-2">
          <Sparkles className="w-3.5 h-3.5" />
          <span>{lyricsMeta.source ? `Lyrics · ${lyricsMeta.source}` : "Lyrics"}</span>
        </div>
        {lyricsMeta.plainLyrics.split(/\r?\n/).map((line, i) => (
          <p
            key={i}
            className={`text-xl sm:text-2xl font-bold leading-snug tracking-tight ${
              line.trim() ? "text-white/90" : "h-4"
            }`}
          >
            {line}
          </p>
        ))}
      </div>
    );
  }

  if (nodes.length === 0) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center px-6">
        <p className="text-lg font-semibold text-white/75">Lyrics unavailable</p>
        <p className="text-sm text-white/45 mt-1 max-w-xs">
          No lyrics were found on YouTube Music or LRCLIB for this track.
        </p>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full flex flex-col">
      {/* Subtle Source & Quick Sync Offset Bar */}
      <div className="flex items-center justify-between gap-2 px-3 sm:px-6 pb-2 text-[11px] text-white/60 shrink-0">
        <span>{lyricsMeta?.source ? `Source: ${lyricsMeta.source}` : "Time-Synced"}</span>
        <div className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2 py-0.5 border border-white/10">
          <button
            type="button"
            onClick={() => setSyncOffset((v) => Number((v - 0.5).toFixed(1)))}
            aria-label="Delay lyrics by 0.5 seconds"
            className="p-1 hover:text-white transition"
            title="Lyrics too fast (-0.5s)"
          >
            <Minus className="w-3 h-3" />
          </button>
          <button
            type="button"
            onClick={() => setSyncOffset(0)}
            className="px-1.5 tabular-nums font-medium hover:text-white transition"
            title="Reset lyric sync offset"
          >
            Sync {syncOffset >= 0 ? `+${syncOffset.toFixed(1)}s` : `${syncOffset.toFixed(1)}s`}
          </button>
          <button
            type="button"
            onClick={() => setSyncOffset((v) => Number((v + 0.5).toFixed(1)))}
            aria-label="Advance lyrics by 0.5 seconds"
            className="p-1 hover:text-white transition"
            title="Lyrics too slow (+0.5s)"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        onWheel={handleUserScrollIntent}
        onTouchStart={handleUserScrollIntent}
        onPointerDown={handleUserScrollIntent}
        className="flex-1 overflow-y-auto no-scrollbar px-3 sm:px-6 pt-[20vh] pb-[40vh] space-y-5 select-none"
      >
        {nodes.map((node, index) => {
          const isActive = index === activeIndex;
          const distance = activeIndex >= 0 ? Math.abs(index - activeIndex) : index;

          // Non-active lines remain blurred unless user scrolls manually
          const blurPx = manualOverride
            ? 0
            : isActive
              ? 0
              : distance === 1
                ? 1.5
                : distance === 2
                  ? 2.2
                  : 3;

          const lineOpacity = manualOverride
            ? isActive
              ? 1
              : 0.78
            : isActive
              ? 1
              : Math.max(0.28, 0.4 - distance * 0.04);

          // Tempo-reactive subtle scale breath on the active lyric line
          const activeScale = isActive ? 1.04 + beatEnergy * 0.035 : 1;

          if (node.type === "interlude") {
            return (
              <button
                key={node.id}
                ref={(el) => {
                  if (el) lineRefs.current.set(node.id, el);
                  else lineRefs.current.delete(node.id);
                }}
                type="button"
                onClick={() => {
                  setManualOverride(false);
                  onSeek(Math.max(0, getSeekTimeForLyric(node) - syncOffset));
                }}
                style={{
                  opacity: isActive ? 1 : lineOpacity,
                  filter: blurPx > 0 ? `blur(${blurPx}px)` : "none",
                }}
                className="block text-left transition-opacity duration-300 origin-left focus:outline-none"
              >
                <InterludeDots active={isActive && isPlaying} beatPulse={beatEnergy} />
              </button>
            );
          }

          return (
            <button
              key={node.id}
              ref={(el) => {
                if (el) lineRefs.current.set(node.id, el);
                else lineRefs.current.delete(node.id);
              }}
              type="button"
              onClick={() => {
                setManualOverride(false);
                onSeek(Math.max(0, getSeekTimeForLyric(node) - syncOffset));
              }}
              style={{
                opacity: lineOpacity,
                transform: `scale(${activeScale}) translateY(${isActive ? "-2px" : "0px"})`,
                filter: blurPx > 0 ? `blur(${blurPx}px)` : "none",
              }}
              className={`block w-full text-left origin-left transition-[transform,opacity] duration-200 ease-out rounded-xl py-1 px-1 hover:opacity-100 focus:outline-none will-change-transform ${
                isActive
                  ? "text-white font-bold drop-shadow-[0_0_24px_rgba(255,255,255,0.5)]"
                  : "text-white/85 font-semibold"
              }`}
            >
              <span
                className={`leading-[1.24] tracking-[-0.02em] flex flex-wrap gap-x-[0.28em] ${
                  isActive
                    ? "text-[1.75rem] sm:text-[2rem] lg:text-[2.15rem]"
                    : "text-2xl sm:text-[1.65rem] lg:text-[1.85rem]"
                }`}
              >
                {node.words.length > 0
                  ? node.words.map((word, wIdx) => {
                      const wordSpan = Math.max(0.08, word.endTime - word.startTime);
                      const wordProgress = isActive
                        ? Math.max(
                            0,
                            Math.min(1, (effectiveTime - word.startTime) / wordSpan),
                          )
                        : effectiveTime > word.endTime
                          ? 1
                          : 0;

                      // Typewriter / pop-up envelope as each word cues in
                      const isWordActive = isActive && wordProgress > 0.05;
                      const isPopPeak =
                        isActive && wordProgress > 0.05 && wordProgress < 0.55;
                      const wordY = !isActive
                        ? 0
                        : isPopPeak
                          ? -3 - beatEnergy * 2
                          : isWordActive
                            ? 0
                            : 3;
                      const wordScale = !isActive
                        ? 1
                        : isPopPeak
                          ? 1.06 + beatEnergy * 0.03
                          : isWordActive
                            ? 1.01
                            : 0.96;

                      return (
                        <span
                          key={`${node.id}-w-${wIdx}`}
                          className="inline-block transition-all duration-150 ease-out"
                          style={{
                            transform: `translateY(${wordY}px) scale(${wordScale})`,
                            color: isActive
                              ? isWordActive
                                ? "#FFFFFF"
                                : "rgba(255,255,255,0.36)"
                              : "inherit",
                            textShadow:
                              isActive && isWordActive
                                ? `0 0 ${14 + beatEnergy * 14}px rgba(255,255,255,0.65)`
                                : "none",
                          }}
                        >
                          {word.text}
                        </span>
                      );
                    })
                  : node.text}
              </span>
            </button>
          );
        })}
      </div>

      {/* Floating Resume / Sync pill */}
      <AnimatePresence>
        {manualOverride && (
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.94 }}
            transition={{ type: "spring", stiffness: 320, damping: 28 }}
            className="absolute bottom-5 left-1/2 -translate-x-1/2 z-20"
          >
            <button
              type="button"
              onClick={handleResumeSync}
              className="flex items-center gap-2 px-4 py-2 rounded-full bg-white/15 backdrop-blur-md border border-white/20 text-white text-sm font-semibold shadow-xl hover:bg-white/25 active:scale-95 transition"
            >
              <RotateCcw className="w-4 h-4" />
              Resume / Sync
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
