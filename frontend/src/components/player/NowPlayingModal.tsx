import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ChevronDown,
  Disc3,
  Heart,
  Loader2,
  MessageSquareQuote,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  Waves,
} from "lucide-react";
import { usePlaybackTime, usePlayer } from "../../context/PlayerContext";
import { Artwork } from "../common/Artwork";
import { LavaLampBackground } from "./LavaLampBackground";
import { SyncedLyrics } from "./SyncedLyrics";

function formatTime(secs: number): string {
  if (!Number.isFinite(secs) || secs < 0) return "0:00";
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

const NowPlayingScrubber: React.FC<{
  fallbackDurationMs: number;
  onSeek: (seconds: number) => void;
}> = ({ fallbackDurationMs, onSeek }) => {
  const { currentTime, duration } = usePlaybackTime();
  const effectiveDuration = duration > 0 ? duration : fallbackDurationMs / 1000;
  const remaining = Math.max(0, effectiveDuration - currentTime);

  return (
    <div className="w-full">
      <input
        type="range"
        min={0}
        max={Math.max(1, effectiveDuration)}
        step={0.1}
        value={Math.min(currentTime, effectiveDuration)}
        onChange={(e) => onSeek(Number(e.target.value))}
        aria-label="Seek audio position"
        className="w-full h-1.5 hover:h-2 transition-all accent-white cursor-pointer rounded-full bg-white/25"
      />
      <div className="flex justify-between text-[11px] text-white/55 tabular-nums mt-1.5">
        <span>{formatTime(currentTime)}</span>
        <span>-{formatTime(remaining)}</span>
      </div>
    </div>
  );
};

const LAYOUT_SPRING = {
  type: "spring" as const,
  stiffness: 210,
  damping: 28,
  mass: 0.9,
};

export const NowPlayingModal: React.FC = () => {
  const {
    currentTrack,
    isPlaying,
    resolvingAudio,
    volume,
    isNowPlayingOpen,
    setNowPlayingOpen,
    isLyricsOpen,
    setLyricsOpen,
    setActiveTab,
    palette,
    lyricsNodes,
    lyricsMeta,
    lyricsLoading,
    audioError,
    dspSettings,
    activeStreamInfo,
    autoDowngraded,
    togglePlay,
    nextTrack,
    prevTrack,
    seek,
    setVolume,
    toggleFavorite,
    isFavorite,
  } = usePlayer();

  if (!currentTrack) return null;

  const fav = isFavorite(currentTrack.id);
  const artUrls = [
    currentTrack.artworkUrlHD,
    currentTrack.artworkUrl,
    currentTrack.proxiedArtworkUrl,
  ];

  let badgeLabel = "High Quality";
  if (currentTrack.isLocal && currentTrack.audioBadge === "Lossless") {
    badgeLabel = "Lossless";
  } else if (dspSettings.spatialEnabled) {
    badgeLabel = "Dolby Atmos · Spatial DSP";
  } else if (autoDowngraded || activeStreamInfo?.tier === "saver") {
    badgeLabel = autoDowngraded ? "Data Saver · Auto" : "Data Saver Opus";
  } else if (activeStreamInfo) {
    badgeLabel =
      activeStreamInfo.tier === "high"
        ? `High Quality ${activeStreamInfo.codec}`
        : `Standard ${activeStreamInfo.codec}`;
  } else {
    badgeLabel = currentTrack.audioBadge ?? "Preview AAC";
  }

  return (
    <AnimatePresence>
      {isNowPlayingOpen && (
        <motion.div
          key="now-playing-sheet"
          initial={{ y: "100%" }}
          animate={{ y: 0 }}
          exit={{ y: "100%" }}
          transition={{ type: "spring", stiffness: 260, damping: 32, mass: 0.9 }}
          className="fixed inset-0 h-[100dvh] z-50 flex flex-col overflow-hidden text-white will-change-transform"
          role="dialog"
          aria-modal="true"
          aria-label="Now Playing"
        >
          <LavaLampBackground
            palette={palette}
            isLyricsMode={isLyricsOpen}
            isPlaying={isPlaying}
          />

          {/* Minimal Top Handle */}
          <div className="relative z-10 flex items-center justify-center px-5 pt-3 sm:pt-4 pb-1 sm:pb-2 shrink-0">
            <button
              type="button"
              onClick={() => setNowPlayingOpen(false)}
              aria-label="Close Now Playing"
              className="group flex flex-col items-center gap-1 py-1 px-6 rounded-full hover:bg-white/10 transition"
            >
              <div className="w-10 h-1 rounded-full bg-white/40 group-hover:bg-white/65 transition" />
              <ChevronDown className="w-4 h-4 text-white/60 group-hover:text-white transition" />
            </button>
          </div>

          {/* Center-first Layout: centered by default, glides left smoothly when Lyrics opened */}
          <div
            className={`relative z-10 flex-1 min-h-0 w-full max-w-6xl mx-auto px-5 sm:px-6 py-2 flex flex-col lg:flex-row items-center overflow-y-auto lg:overflow-visible no-scrollbar ${
              isLyricsOpen ? "lg:justify-between gap-6 lg:gap-12" : "justify-center"
            }`}
          >
            <motion.div
              layout
              transition={LAYOUT_SPRING}
              className={`w-full max-w-[360px] sm:max-w-[380px] flex-col items-center justify-center text-center gap-3 sm:gap-5 shrink-0 ${
                isLyricsOpen ? "hidden lg:flex" : "flex"
              }`}
            >
              {/* Artwork */}
              <motion.div
                layout
                animate={{ scale: isPlaying ? 1 : 0.94 }}
                transition={LAYOUT_SPRING}
                className="w-[185px] sm:w-[300px] aspect-square rounded-2xl overflow-hidden shadow-[0_24px_60px_rgba(0,0,0,0.55)] bg-zinc-900/75 ring-1 ring-white/20 flex items-center justify-center"
              >
                <Artwork
                  urls={artUrls}
                  alt={currentTrack.album}
                  eager
                  className="w-full h-full object-cover"
                  fallback={<Disc3 className="w-20 h-20 text-white/30" />}
                />
              </motion.div>

              {/* Centered Metadata & Interactive Quality Badge */}
              <motion.div layout transition={LAYOUT_SPRING} className="w-full space-y-1 px-2">
                <h2 className="text-xl sm:text-2xl font-bold sf-display truncate">
                  {currentTrack.title}
                </h2>
                <p className="text-sm sm:text-base text-white/70 truncate">
                  {currentTrack.artist} · {currentTrack.album}
                </p>

                <div className="flex flex-col items-center gap-1.5 pt-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setNowPlayingOpen(false);
                      setActiveTab("settings");
                    }}
                    title="Open Audio Settings"
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full apple-glass-dark text-[11px] font-medium tracking-wide text-white/90 hover:bg-white/20 transition"
                  >
                    {resolvingAudio ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Waves className="w-3 h-3" />
                    )}
                    <span>{resolvingAudio ? "Resolving full stream..." : badgeLabel}</span>
                  </button>
                  {audioError && (
                    <span className="text-xs text-rose-200 truncate max-w-xs">{audioError}</span>
                  )}
                </div>
              </motion.div>

              {/* Scrubber */}
              <motion.div layout transition={LAYOUT_SPRING} className="w-full">
                <NowPlayingScrubber
                  fallbackDurationMs={currentTrack.durationMs}
                  onSeek={seek}
                />
              </motion.div>

              {/* Transport Controls */}
              <motion.div
                layout
                transition={LAYOUT_SPRING}
                className="flex items-center justify-center gap-8"
              >
                <button
                  type="button"
                  onClick={() => void prevTrack()}
                  aria-label="Previous track"
                  className="p-2 text-white/85 hover:text-white active:scale-90 transition"
                >
                  <SkipBack className="w-7 h-7 fill-current" />
                </button>

                <button
                  type="button"
                  onClick={() => void togglePlay()}
                  aria-label={isPlaying ? "Pause" : "Play"}
                  className="w-[60px] h-[60px] rounded-full bg-white text-black flex items-center justify-center shadow-2xl hover:scale-105 active:scale-95 transition"
                >
                  {resolvingAudio ? (
                    <Loader2 className="w-6 h-6 animate-spin" />
                  ) : isPlaying ? (
                    <Pause className="w-6 h-6 fill-current" />
                  ) : (
                    <Play className="w-6 h-6 fill-current ml-0.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void nextTrack()}
                  aria-label="Next track"
                  className="p-2 text-white/85 hover:text-white active:scale-90 transition"
                >
                  <SkipForward className="w-7 h-7 fill-current" />
                </button>
              </motion.div>

              {/* Volume Slider */}
              <motion.div
                layout
                transition={LAYOUT_SPRING}
                className="w-full flex items-center gap-3"
              >
                <Volume2 className="w-4 h-4 text-white/55 shrink-0" />
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={volume}
                  onChange={(e) => setVolume(Number(e.target.value))}
                  aria-label="Volume"
                  className="w-full h-1.5 hover:h-2 transition-all accent-white cursor-pointer rounded-full bg-white/25"
                />
              </motion.div>
            </motion.div>

            {/* Synced Lyrics Column */}
            <AnimatePresence mode="popLayout">
              {isLyricsOpen && (
                <motion.div
                  key="lyrics-panel"
                  initial={{ opacity: 0, x: 48 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 48 }}
                  transition={LAYOUT_SPRING}
                  className="flex-1 w-full h-full min-h-0 flex flex-col will-change-transform"
                >
                  <div className="flex lg:hidden items-center justify-between gap-3 pb-3 border-b border-white/10">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-lg overflow-hidden shrink-0">
                        <Artwork
                          urls={[currentTrack.artworkUrl, currentTrack.proxiedArtworkUrl]}
                          alt={currentTrack.album}
                          className="w-full h-full object-cover"
                          fallback={<Disc3 className="w-5 h-5 text-white/40" />}
                        />
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold truncate">{currentTrack.title}</p>
                        <p className="text-xs text-white/65 truncate">{currentTrack.artist}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void togglePlay()}
                      aria-label={isPlaying ? "Pause" : "Play"}
                      className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center shrink-0"
                    >
                      {isPlaying ? (
                        <Pause className="w-4 h-4 fill-current" />
                      ) : (
                        <Play className="w-4 h-4 fill-current ml-0.5" />
                      )}
                    </button>
                  </div>

                  <div className="flex-1 min-h-0">
                    <SyncedLyrics
                      nodes={lyricsNodes}
                      lyricsMeta={lyricsMeta}
                      loading={lyricsLoading}
                      isPlaying={isPlaying}
                      onSeek={seek}
                    />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Clean Bottom Action Dock: Lyrics & Favorite */}
          <div className="relative z-10 flex items-center justify-center gap-4 px-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2 shrink-0">
            <button
              type="button"
              onClick={() => setLyricsOpen(!isLyricsOpen)}
              aria-label="Toggle Lyrics"
              aria-pressed={isLyricsOpen}
              className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-semibold transition active:scale-95 ${
                isLyricsOpen
                  ? "bg-white text-black shadow-[0_8px_28px_rgba(255,255,255,0.3)]"
                  : "apple-glass-dark text-white/90 hover:bg-white/20"
              }`}
            >
              <MessageSquareQuote className="w-4 h-4" />
              <span>Lyrics</span>
            </button>

            <button
              type="button"
              onClick={() => toggleFavorite(currentTrack)}
              aria-label={fav ? "Remove from Favorites" : "Favorite"}
              aria-pressed={fav}
              className={`inline-flex items-center gap-2 px-5 py-2.5 rounded-full text-xs font-semibold transition active:scale-95 ${
                fav
                  ? "bg-[#FA2D48]/30 backdrop-blur-xl text-white border border-[#FA2D48]/60 shadow-[inset_0_1px_0_rgba(255,255,255,0.22)]"
                  : "apple-glass-dark text-white/90 hover:bg-white/20"
              }`}
            >
              <Heart className={`w-4 h-4 ${fav ? "fill-[#FA2D48] text-[#FA2D48]" : ""}`} />
              <span>{fav ? "Favorited" : "Favorite"}</span>
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
