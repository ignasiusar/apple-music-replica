import React from "react";
import { motion } from "framer-motion";
import {
  Disc3,
  Loader2,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
} from "lucide-react";
import { usePlaybackTime, usePlayer } from "../../context/PlayerContext";
import { Artwork } from "../common/Artwork";

const MiniProgressHairline: React.FC<{ fallbackDurationMs: number }> = ({
  fallbackDurationMs,
}) => {
  const { currentTime, duration } = usePlaybackTime();
  const total = duration > 0 ? duration : fallbackDurationMs / 1000;
  const progressPct = total > 0 ? Math.min(100, (currentTime / total) * 100) : 0;

  return (
    <div
      className="absolute bottom-0 left-3 right-3 h-[2px] bg-white/10 rounded-full overflow-hidden pointer-events-none"
    >
      <div
        className="h-full bg-[#FA2D48] transition-[width] duration-150"
        style={{ width: `${progressPct}%` }}
      />
    </div>
  );
};

export const MiniPlayer: React.FC = () => {
  const {
    currentTrack,
    isPlaying,
    resolvingAudio,
    isNowPlayingOpen,
    shuffleEnabled,
    toggleShuffle,
    repeatMode,
    cycleRepeatMode,
    togglePlay,
    nextTrack,
    prevTrack,
    setNowPlayingOpen,
  } = usePlayer();

  if (!currentTrack || isNowPlayingOpen) return null;

  return (
    <div
      className="fixed left-3 right-3 bottom-[74px] md:left-[236px] md:right-0 md:bottom-4 z-30 flex justify-center pointer-events-none px-0 md:px-6"
      role="region"
      aria-label="Mini player"
    >
      <motion.div
        initial={{ y: 20, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 20, opacity: 0 }}
        transition={{ type: "spring", stiffness: 300, damping: 30 }}
        className="pointer-events-auto relative w-full max-w-[580px] rounded-full apple-glass shadow-[0_14px_40px_rgba(0,0,0,0.38)] px-3 sm:px-4 py-2 flex items-center justify-between gap-3 select-none"
      >
        <MiniProgressHairline fallbackDurationMs={currentTrack.durationMs} />

        {/* Left Transport Cluster (Apple Music Web Floating Pill style) */}
        <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
          <button
            type="button"
            onClick={toggleShuffle}
            aria-label="Shuffle"
            aria-pressed={shuffleEnabled}
            className={`hidden sm:flex w-7 h-7 rounded-full items-center justify-center transition ${
              shuffleEnabled
                ? "text-[#FA2D48]"
                : "text-zinc-500 dark:text-white/55 hover:text-zinc-900 dark:hover:text-white"
            }`}
          >
            <Shuffle className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => void prevTrack()}
            aria-label="Previous track"
            className="hidden sm:flex w-8 h-8 rounded-full items-center justify-center text-zinc-800 dark:text-white/85 hover:bg-black/5 dark:hover:bg-white/10 active:scale-90 transition"
          >
            <SkipBack className="w-4 h-4 fill-current" />
          </button>

          <button
            type="button"
            onClick={() => void togglePlay()}
            aria-label={isPlaying ? "Pause" : "Play"}
            className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-900 dark:text-white hover:bg-black/5 dark:hover:bg-white/10 active:scale-90 transition"
          >
            {resolvingAudio ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : isPlaying ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void nextTrack()}
            aria-label="Next track"
            className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-800 dark:text-white/85 hover:bg-black/5 dark:hover:bg-white/10 active:scale-90 transition"
          >
            <SkipForward className="w-4 h-4 fill-current" />
          </button>

          <button
            type="button"
            onClick={cycleRepeatMode}
            aria-label="Repeat mode"
            className={`hidden sm:flex w-7 h-7 rounded-full items-center justify-center transition ${
              repeatMode !== "off"
                ? "text-[#FA2D48]"
                : "text-zinc-500 dark:text-white/55 hover:text-zinc-900 dark:hover:text-white"
            }`}
          >
            {repeatMode === "one" ? (
              <Repeat1 className="w-3.5 h-3.5" />
            ) : (
              <Repeat className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {/* Center Track Capsule (Click to open Full-Screen Now Playing) */}
        <button
          type="button"
          onClick={() => setNowPlayingOpen(true)}
          className="flex items-center gap-2.5 min-w-0 flex-1 px-2 py-0.5 rounded-full hover:bg-black/[0.04] dark:hover:bg-white/[0.07] transition text-left"
        >
          <div className="w-8 h-8 rounded-md overflow-hidden shrink-0 bg-zinc-800 flex items-center justify-center shadow-sm">
            <Artwork
              urls={[currentTrack.artworkUrl, currentTrack.proxiedArtworkUrl]}
              alt={currentTrack.album}
              eager
              className="w-full h-full object-cover"
              fallback={<Disc3 className="w-4 h-4 text-white/50" />}
            />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-zinc-900 dark:text-white truncate leading-tight">
              {currentTrack.title}
            </p>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate leading-tight">
              {currentTrack.artist}
            </p>
          </div>
        </button>

        {/* Right Expand / Now Playing Cue */}
        <button
          type="button"
          onClick={() => setNowPlayingOpen(true)}
          aria-label="Open Now Playing"
          className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-600 dark:text-white/70 hover:text-zinc-950 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition shrink-0"
        >
          <Maximize2 className="w-3.5 h-3.5 hidden sm:block" />
          <Volume2 className="w-4 h-4 sm:hidden" />
        </button>
      </motion.div>
    </div>
  );
};
