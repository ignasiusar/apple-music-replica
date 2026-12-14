import React from "react";
import { Play, Pause } from "lucide-react";
import { usePlayer } from "../../context/PlayerContext";
import type { PlaySource, Track } from "../../types/music";
import { Artwork } from "./Artwork";

interface TrackCardProps {
  track: Track;
  queue?: Track[];
  subtitle?: string;
  source?: PlaySource;
}

export const TrackCard: React.FC<TrackCardProps> = ({
  track,
  queue,
  subtitle,
  source = "queue",
}) => {
  const { currentTrack, isPlaying, playTrack, togglePlay, isTvMode } = usePlayer();
  const isCurrent = currentTrack?.id === track.id;

  const handleClick = () => {
    if (isCurrent) {
      void togglePlay();
    } else {
      void playTrack(track, queue, false, 0, source);
    }
  };

  return (
    <button
      type="button"
      data-focusable
      onClick={handleClick}
      className="group text-left w-full min-w-0 overflow-hidden rounded-xl"
    >
      <div className="relative aspect-square rounded-xl overflow-hidden bg-zinc-200 dark:bg-zinc-900 shadow-md ring-1 ring-black/5 dark:ring-white/10">
        <Artwork
          urls={[track.artworkUrl, track.proxiedArtworkUrl, track.artworkUrlHD]}
          alt={track.album}
          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
          fallback={<div className="w-full h-full bg-gradient-to-br from-[#FA2D48]/70 to-purple-700/70" />}
        />

        <div
          className={`absolute inset-0 bg-black/25 flex items-end justify-end p-2.5 transition-opacity duration-200 ${
            isCurrent || isTvMode
              ? "opacity-100"
              : "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"
          }`}
        >
          <span className="w-9 h-9 rounded-full bg-black/70 text-white flex items-center justify-center shadow-md">
            {isCurrent && isPlaying ? (
              <Pause className="w-4 h-4 fill-current" />
            ) : (
              <Play className="w-4 h-4 fill-current ml-0.5" />
            )}
          </span>
        </div>
      </div>

      <p
        className={`mt-2 font-medium truncate ${
          isTvMode ? "text-lg" : "text-sm"
        } ${
          isCurrent
            ? "text-[#FA243C] dark:text-[#FA2D48]"
            : "text-zinc-900 dark:text-white"
        }`}
      >
        {track.title}
      </p>
      <p className={`truncate text-zinc-500 dark:text-zinc-400 ${isTvMode ? "text-sm" : "text-xs"}`}>
        {subtitle ?? track.artist}
      </p>
    </button>
  );
};

interface TrackRowProps {
  track: Track;
  index?: number;
  queue?: Track[];
  source?: PlaySource;
}

function formatDuration(ms: number): string {
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export const TrackRow: React.FC<TrackRowProps> = ({
  track,
  index,
  queue,
  source = "queue",
}) => {
  const { currentTrack, isPlaying, playTrack, togglePlay } = usePlayer();
  const isCurrent = currentTrack?.id === track.id;

  return (
    <button
      type="button"
      data-focusable
      onClick={() => (isCurrent ? void togglePlay() : void playTrack(track, queue, false, 0, source))}
      className="w-full min-w-0 flex items-center gap-3 px-2 sm:px-3 py-2 rounded-xl hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition text-left group overflow-hidden"
    >
      {typeof index === "number" && (
        <span className="w-5 text-xs text-zinc-400 tabular-nums text-right shrink-0">
          {isCurrent && isPlaying ? "▶" : index + 1}
        </span>
      )}

      <div className="w-11 h-11 rounded-lg overflow-hidden bg-zinc-200 dark:bg-zinc-800 shrink-0 relative">
        <Artwork
          urls={[track.artworkUrl, track.proxiedArtworkUrl]}
          alt={track.album}
          className="w-full h-full object-cover"
          fallback={<div className="w-full h-full bg-gradient-to-br from-[#FA2D48]/60 to-indigo-700/60" />}
        />
      </div>

      <div className="min-w-0 flex-1">
        <p
          className={`text-sm font-medium truncate ${
            isCurrent ? "text-[#FA243C] dark:text-[#FA2D48]" : "text-zinc-900 dark:text-white"
          }`}
        >
          {track.title}
        </p>
        <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
          {track.artist} · {track.album}
        </p>
      </div>

      <span className="text-xs text-zinc-400 tabular-nums shrink-0">
        {formatDuration(track.durationMs)}
      </span>
    </button>
  );
};
