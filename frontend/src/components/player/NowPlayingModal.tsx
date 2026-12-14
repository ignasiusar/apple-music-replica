import React, { useEffect, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ChevronDown,
  Disc3,
  Heart,
  Infinity as InfinityIcon,
  ListMusic,
  Loader2,
  MessageSquareQuote,
  MoreHorizontal,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  Waves,
} from "lucide-react";
import { usePlaybackTime, usePlayer } from "../../context/PlayerContext";
import { Artwork } from "../common/Artwork";
import { Skeleton } from "../common/Skeleton";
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
  qualityBadge: string;
  resolvingAudio: boolean;
  onSeek: (seconds: number) => void;
}> = ({ fallbackDurationMs, qualityBadge, resolvingAudio, onSeek }) => {
  const { currentTime, duration } = usePlaybackTime();
  const effectiveDuration = duration > 0 ? duration : fallbackDurationMs / 1000;
  const remaining = Math.max(0, effectiveDuration - currentTime);

  return (
    <div className="w-full">
      {resolvingAudio ? (
        <Skeleton className="w-full h-2 rounded-full !bg-white/20 my-1.5" />
      ) : (
        <input
          type="range"
          data-focusable
          min={0}
          max={Math.max(1, effectiveDuration)}
          step={0.1}
          value={Math.min(currentTime, effectiveDuration)}
          onChange={(e) => onSeek(Number(e.target.value))}
          aria-label="Seek audio position"
          className="w-full h-1.5 hover:h-2 transition-all accent-white cursor-pointer rounded-full bg-white/25"
        />
      )}
      <div className="flex items-center justify-between text-[11px] text-white/60 tabular-nums mt-1.5">
        <span>{formatTime(currentTime)}</span>
        <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-white/75">
          <Waves className="w-3 h-3" />
          <span>{qualityBadge}</span>
        </span>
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
    queue,
    isPlaying,
    resolvingAudio,
    isBuffering,
    volume,
    isNowPlayingOpen,
    setNowPlayingOpen,
    isLyricsOpen,
    setLyricsOpen,
    isQueueOpen,
    setQueueOpen,
    isTvMode,
    lavaLampEnabled,
    autoplayEnabled,
    setAutoplayEnabled,
    setActiveTab,
    palette,
    lyricsNodes,
    lyricsMeta,
    lyricsLoading,
    audioError,
    dspSettings,
    activeStreamInfo,
    autoDowngraded,
    playTrack,
    togglePlay,
    nextTrack,
    prevTrack,
    seek,
    setVolume,
    toggleFavorite,
    isFavorite,
  } = usePlayer();

  const tvPlayBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (isNowPlayingOpen && isTvMode) {
      window.setTimeout(() => tvPlayBtnRef.current?.focus(), 60);
    }
  }, [isNowPlayingOpen, isTvMode]);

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
    badgeLabel = "Spatial DSP";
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

  const userQueueTracks = queue.filter((t) => !t.isAutoplay);
  const autoplayTracks = queue.filter((t) => t.isAutoplay);

  const staticGradientBg = `radial-gradient(circle at 22% 18%, ${palette[0]}cc 0%, transparent 55%), radial-gradient(circle at 78% 82%, ${palette[1]}99 0%, #0b0b0d 80%)`;

  return (
    <AnimatePresence>
      {isNowPlayingOpen && (
        <motion.div
          key="now-playing-sheet"
          initial={{ y: "100%" }}
          animate={{ y: 0 }}
          exit={{ y: "100%" }}
          transition={{ type: "spring", stiffness: 260, damping: 30 }}
          className="fixed inset-0 h-[100dvh] z-50 flex flex-col text-white overflow-hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Now Playing"
        >
          {lavaLampEnabled ? (
            <LavaLampBackground
              palette={palette}
              isLyricsMode={isLyricsOpen}
              isPlaying={isPlaying}
            />
          ) : (
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-[#18181b]"
              style={{ background: isTvMode ? "#1c1c1e" : staticGradientBg }}
            />
          )}

          {/* Sheet Header */}
          <div className="relative z-10 flex items-center justify-between px-4 sm:px-8 pt-3.5 pb-1.5 shrink-0">
            <button
              type="button"
              data-focusable
              onClick={() => setNowPlayingOpen(false)}
              aria-label="Minimize Now Playing"
              className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition"
            >
              <ChevronDown className="w-5 h-5" />
            </button>

            <div className="w-10 h-1 rounded-full bg-white/30" />

            <button
              type="button"
              data-focusable
              onClick={() => {
                setNowPlayingOpen(false);
                setActiveTab("settings");
              }}
              aria-label="Open Audio Settings"
              className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center transition"
            >
              <MoreHorizontal className="w-5 h-5" />
            </button>
          </div>

          {/* Main Stage: Artwork + Metadata (Left-aligned mobile style, TV 10-foot right lyrics) */}
          <div
            className={`relative z-10 flex-1 min-h-0 flex flex-col lg:flex-row items-center px-5 sm:px-10 py-2 max-w-6xl w-full mx-auto transition-all duration-500 ${
              isLyricsOpen || isQueueOpen || isTvMode
                ? "justify-between gap-6 lg:gap-12"
                : "justify-center"
            }`}
          >
            <motion.div
              layout
              transition={LAYOUT_SPRING}
              className={`w-full max-w-[360px] sm:max-w-[390px] flex-col items-center justify-center gap-3.5 sm:gap-5 shrink-0 ${
                (isLyricsOpen || isQueueOpen) && !isTvMode ? "hidden lg:flex" : "flex"
              }`}
            >
              {/* Artwork */}
              <motion.div
                layout
                animate={{ scale: isPlaying ? 1 : 0.94 }}
                transition={LAYOUT_SPRING}
                className="w-[240px] sm:w-[310px] aspect-square rounded-2xl overflow-hidden shadow-[0_24px_60px_rgba(0,0,0,0.55)] bg-zinc-900/75 ring-1 ring-white/20 flex items-center justify-center"
              >
                <Artwork
                  urls={artUrls}
                  alt={currentTrack.album}
                  eager
                  className="w-full h-full object-cover"
                  fallback={<Disc3 className="w-20 h-20 text-white/30" />}
                />
              </motion.div>

              {/* Left-aligned Title / Artist + More Pill (Fase C-4 reference) */}
              <motion.div
                layout
                transition={LAYOUT_SPRING}
                className="w-full flex items-center justify-between gap-3 px-1 text-left"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  {resolvingAudio ? (
                    <div className="space-y-2 py-1">
                      <Skeleton className="h-6 w-48 !bg-white/20" />
                      <Skeleton className="h-4 w-32 !bg-white/15" />
                    </div>
                  ) : (
                    <>
                      <h2 className="text-xl sm:text-2xl font-bold sf-display truncate">
                        {currentTrack.title}
                      </h2>
                      <p className="text-sm sm:text-base text-white/75 truncate">
                        {currentTrack.artist} · {currentTrack.album}
                      </p>
                    </>
                  )}
                  {audioError && (
                    <p className="text-xs text-rose-200 truncate pt-0.5">{audioError}</p>
                  )}
                </div>

                <button
                  type="button"
                  data-focusable
                  onClick={() => {
                    setQueueOpen(!isQueueOpen);
                    if (!isQueueOpen) setLyricsOpen(false);
                  }}
                  aria-label="Toggle Queue"
                  className="w-9 h-9 rounded-full bg-white/12 hover:bg-white/20 flex items-center justify-center shrink-0 transition"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
              </motion.div>

              {/* Scrubber with Centered Quality Badge */}
              <motion.div layout transition={LAYOUT_SPRING} className="w-full px-1">
                <NowPlayingScrubber
                  fallbackDurationMs={currentTrack.durationMs}
                  qualityBadge={resolvingAudio ? "Resolving..." : badgeLabel}
                  resolvingAudio={resolvingAudio}
                  onSeek={seek}
                />
              </motion.div>

              {/* Transport Controls */}
              <motion.div
                layout
                transition={LAYOUT_SPRING}
                className="flex items-center justify-center gap-9"
              >
                <button
                  type="button"
                  data-focusable
                  onClick={() => void prevTrack()}
                  aria-label="Previous track"
                  className="p-2 text-white/85 hover:text-white active:scale-90 transition rounded-full"
                >
                  <SkipBack className="w-8 h-8 fill-current" />
                </button>

                <button
                  ref={tvPlayBtnRef}
                  type="button"
                  data-focusable
                  onClick={() => void togglePlay()}
                  aria-label={isPlaying ? "Pause" : "Play"}
                  className="w-[64px] h-[64px] rounded-full bg-white text-black flex items-center justify-center shadow-2xl hover:scale-105 active:scale-95 transition"
                >
                  {resolvingAudio || isBuffering ? (
                    <Loader2 className="w-7 h-7 animate-spin" />
                  ) : isPlaying ? (
                    <Pause className="w-7 h-7 fill-current" />
                  ) : (
                    <Play className="w-7 h-7 fill-current ml-0.5" />
                  )}
                </button>

                <button
                  type="button"
                  data-focusable
                  onClick={() => void nextTrack()}
                  aria-label="Next track"
                  className="p-2 text-white/85 hover:text-white active:scale-90 transition rounded-full"
                >
                  <SkipForward className="w-8 h-8 fill-current" />
                </button>
              </motion.div>

              {/* Volume Slider */}
              <motion.div
                layout
                transition={LAYOUT_SPRING}
                className="w-full flex items-center gap-3 px-1"
              >
                <Volume2 className="w-4 h-4 text-white/55 shrink-0" />
                <input
                  type="range"
                  data-focusable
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

            {/* Right Panel: Synced Lyrics (auto-shown in TV mode too) */}
            <AnimatePresence mode="popLayout">
              {(isLyricsOpen || (isTvMode && !isQueueOpen)) && (
                <motion.div
                  key="lyrics-panel"
                  initial={{ opacity: 0, x: 40 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 40 }}
                  transition={LAYOUT_SPRING}
                  className="flex-1 w-full h-full min-h-0 flex flex-col will-change-transform"
                >
                  {/* Fase C-4 mini track header in Lyrics mobile mode */}
                  <div className="flex lg:hidden items-center justify-between gap-3 pb-3 border-b border-white/10">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-lg overflow-hidden shrink-0">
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

              {/* Up Next & Autoplay Queue Drawer (Fase B 4.6) */}
              {isQueueOpen && (
                <motion.div
                  key="queue-panel"
                  initial={{ opacity: 0, x: 40 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 40 }}
                  transition={LAYOUT_SPRING}
                  className="flex-1 w-full h-full min-h-0 flex flex-col bg-black/25 rounded-2xl border border-white/10 p-4 overflow-hidden"
                >
                  <div className="flex items-center justify-between pb-3 border-b border-white/10 shrink-0">
                    <div>
                      <h3 className="text-base font-bold sf-display">Up Next</h3>
                      <p className="text-xs text-white/60">{queue.length} tracks in queue</p>
                    </div>
                    <button
                      type="button"
                      data-focusable
                      onClick={() => setAutoplayEnabled(!autoplayEnabled)}
                      aria-pressed={autoplayEnabled}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition ${
                        autoplayEnabled
                          ? "bg-[#FA2D48] text-white"
                          : "bg-white/10 text-white/75"
                      }`}
                    >
                      <InfinityIcon className="w-4 h-4" />
                      <span>Autoplay</span>
                    </button>
                  </div>

                  <div className="flex-1 overflow-y-auto no-scrollbar py-2 space-y-1">
                    {userQueueTracks.map((tr) => {
                      const active = tr.id === currentTrack.id;
                      return (
                        <button
                          key={`uq-${tr.id}`}
                          type="button"
                          data-focusable
                          onClick={() => void playTrack(tr)}
                          className={`w-full flex items-center gap-3 p-2 rounded-xl text-left transition ${
                            active ? "bg-white/15" : "hover:bg-white/10"
                          }`}
                        >
                          <div className="w-10 h-10 rounded-lg overflow-hidden shrink-0">
                            <Artwork
                              urls={[tr.artworkUrl, tr.proxiedArtworkUrl]}
                              alt={tr.album}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className={`text-sm font-semibold truncate ${active ? "text-[#FA2D48]" : "text-white"}`}>
                              {tr.title}
                            </p>
                            <p className="text-xs text-white/65 truncate">{tr.artist}</p>
                          </div>
                        </button>
                      );
                    })}

                    {autoplayTracks.length > 0 && (
                      <>
                        <div className="flex items-center gap-2 pt-3 pb-1 px-2 text-xs font-bold uppercase tracking-wider text-white/70">
                          <InfinityIcon className="w-4 h-4 text-[#FA2D48]" />
                          <span>Autoplay</span>
                        </div>
                        {autoplayTracks.map((tr) => {
                          const active = tr.id === currentTrack.id;
                          return (
                            <button
                              key={`ap-${tr.id}`}
                              type="button"
                              data-focusable
                              onClick={() => void playTrack(tr, undefined, false, 0, "autoplay")}
                              className={`w-full flex items-center gap-3 p-2 rounded-xl text-left transition ${
                                active ? "bg-white/15" : "hover:bg-white/10"
                              }`}
                            >
                              <div className="w-10 h-10 rounded-lg overflow-hidden shrink-0">
                                <Artwork
                                  urls={[tr.artworkUrl, tr.proxiedArtworkUrl]}
                                  alt={tr.album}
                                  className="w-full h-full object-cover"
                                />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className={`text-sm font-semibold truncate ${active ? "text-[#FA2D48]" : "text-white"}`}>
                                  {tr.title}
                                </p>
                                <p className="text-xs text-white/65 truncate">
                                  {tr.artist}
                                  {tr.reason ? ` · ${tr.reason}` : ""}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Bottom Utility Row: Lyrics, Autoplay Queue, Favorite */}
          <div className="relative z-10 flex items-center justify-center gap-3 px-6 pt-1 pb-[max(1.25rem,env(safe-area-inset-bottom))] shrink-0">
            <button
              type="button"
              data-focusable
              onClick={() => {
                setLyricsOpen(!isLyricsOpen);
                if (!isLyricsOpen) setQueueOpen(false);
              }}
              aria-pressed={isLyricsOpen}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-semibold transition ${
                isLyricsOpen
                  ? "bg-white text-black shadow-lg"
                  : "bg-white/12 text-white/85 hover:bg-white/20"
              }`}
            >
              <MessageSquareQuote className="w-4 h-4" />
              <span>Lyrics</span>
            </button>

            <button
              type="button"
              data-focusable
              onClick={() => {
                setQueueOpen(!isQueueOpen);
                if (!isQueueOpen) setLyricsOpen(false);
              }}
              aria-pressed={isQueueOpen}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-semibold transition ${
                isQueueOpen
                  ? "bg-white text-black shadow-lg"
                  : "bg-white/12 text-white/85 hover:bg-white/20"
              }`}
            >
              <ListMusic className="w-4 h-4" />
              <span>Queue</span>
            </button>

            <button
              type="button"
              data-focusable
              onClick={() => toggleFavorite(currentTrack)}
              aria-pressed={fav}
              aria-label={fav ? "Remove from Favorites" : "Add to Favorites"}
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-full text-xs font-semibold transition ${
                fav
                  ? "bg-[#FA2D48] text-white shadow-lg"
                  : "bg-white/12 text-white/85 hover:bg-white/20"
              }`}
            >
              <Heart className={`w-4 h-4 ${fav ? "fill-current" : ""}`} />
              <span>{fav ? "Favorited" : "Favorite"}</span>
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
