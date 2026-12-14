import React, { useEffect, useState } from "react";
import { ArrowLeft, Play, Shuffle } from "lucide-react";
import { usePlayer } from "../context/PlayerContext";
import {
  lookupAlbumTracks,
  lookupArtistTracks,
  lookupYtMusicAlbum,
  searchUnified,
} from "../services/api";
import type { CollectionSummary, Track } from "../types/music";
import { Artwork } from "../components/common/Artwork";
import { SkeletonTrackRow } from "../components/common/Skeleton";
import { TrackRow } from "../components/common/TrackCard";

interface CollectionDetailViewProps {
  collection: CollectionSummary;
  onBack: () => void;
}

export const CollectionDetailView: React.FC<CollectionDetailViewProps> = ({
  collection,
  onBack,
}) => {
  const { playTrack } = usePlayer();
  const [tracks, setTracks] = useState<Track[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);

    const loadTracks = async () => {
      if (collection.artistId && collection.artistName) {
        return lookupArtistTracks(collection.artistId, collection.artistName, controller.signal);
      }
      if (collection.albumId) {
        if (collection.albumSource === "ytmusic" || collection.albumId.startsWith("MPREb_")) {
          return lookupYtMusicAlbum(collection.albumId, controller.signal);
        }
        return lookupAlbumTracks(collection.albumId, controller.signal);
      }
      const res = await searchUnified(collection.query, controller.signal);
      return res.songs;
    };

    loadTracks()
      .then((res) => {
        if (!controller.signal.aborted) setTracks(res);
      })
      .catch((err) => {
        if (!controller.signal.aborted && (err as Error).name !== "AbortError") setTracks([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [
    collection.albumId,
    collection.albumSource,
    collection.artistId,
    collection.artistName,
    collection.query,
  ]);

  const handlePlayAll = () => {
    if (tracks.length > 0) {
      void playTrack(tracks[0], tracks);
    }
  };

  const handleShuffle = () => {
    if (tracks.length === 0) return;
    const shuffled = [...tracks].sort(() => Math.random() - 0.5);
    void playTrack(shuffled[0], shuffled);
  };

  return (
    <div className="space-y-8">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex items-center gap-2 text-sm font-medium text-[#FA243C] dark:text-[#FA2D48] hover:opacity-80 transition"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back</span>
      </button>

      <div className="flex flex-col sm:flex-row items-center sm:items-end gap-6 pb-4 border-b border-black/10 dark:border-white/10">
        <div
          className={`w-48 h-48 sm:w-56 sm:h-56 rounded-2xl overflow-hidden shrink-0 shadow-2xl bg-gradient-to-br ${collection.gradient} flex items-center justify-center`}
        >
          <Artwork
            urls={[collection.coverUrl, tracks[0]?.artworkUrl, tracks[0]?.proxiedArtworkUrl]}
            alt={collection.title}
            className="w-full h-full object-cover"
            fallback={
              <span className="text-lg font-bold text-white/90 px-4 text-center sf-display">
                {collection.title}
              </span>
            }
          />
        </div>

        <div className="flex-1 min-w-0 text-center sm:text-left space-y-2">
          <p className="text-xs font-bold uppercase tracking-[0.14em] text-[#FA243C] dark:text-[#FA2D48]">
            {collection.badge}
          </p>
          <h1 className="text-3xl sm:text-4xl font-bold sf-display">{collection.title}</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 max-w-xl">
            {collection.subtitle}
          </p>

          <div className="flex items-center justify-center sm:justify-start gap-3 pt-3">
            <button
              type="button"
              onClick={handlePlayAll}
              disabled={tracks.length === 0}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-[#FA243C] dark:bg-[#FA2D48] text-white text-sm font-semibold shadow-md hover:opacity-90 active:scale-95 transition disabled:opacity-40"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Play</span>
            </button>
            <button
              type="button"
              onClick={handleShuffle}
              disabled={tracks.length === 0}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-zinc-100 dark:bg-[#1C1C1E] text-zinc-900 dark:text-white text-sm font-semibold hover:opacity-90 active:scale-95 transition disabled:opacity-40"
            >
              <Shuffle className="w-4 h-4" />
              <span>Shuffle</span>
            </button>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="space-y-2">
          {Array.from({ length: 8 }).map((_, i) => (
            <SkeletonTrackRow key={i} />
          ))}
        </div>
      ) : tracks.length === 0 ? (
        <p className="text-sm text-zinc-500 py-8">No tracks found in this collection.</p>
      ) : (
        <div className="space-y-1">
          {tracks.map((track, idx) => (
            <TrackRow key={track.id} track={track} index={idx} queue={tracks} />
          ))}
        </div>
      )}
    </div>
  );
};
