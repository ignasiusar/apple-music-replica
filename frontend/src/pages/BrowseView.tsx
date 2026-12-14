import React, { useEffect, useState } from "react";
import { usePlayer } from "../context/PlayerContext";
import { CURATED_MOODS, fetchCategoryArtworks, searchSongs } from "../services/api";
import type { Track } from "../types/music";
import { directFromProxy } from "../utils/artwork";
import { Artwork } from "../components/common/Artwork";
import { PageHeader } from "../components/common/PageHeader";
import { Skeleton, SkeletonCard } from "../components/common/Skeleton";
import { TrackCard } from "../components/common/TrackCard";

export const BrowseView: React.FC = () => {
  const { isTvMode } = usePlayer();
  const [selectedMood, setSelectedMood] = useState(CURATED_MOODS[0]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [artMap, setArtMap] = useState<Record<string, string>>({});
  const [artLoading, setArtLoading] = useState(true);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setArtLoading(true);
    fetchCategoryArtworks(controller.signal)
      .then((arts) => {
        if (!controller.signal.aborted) setArtMap(arts);
      })
      .finally(() => {
        if (!controller.signal.aborted) setArtLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    searchSongs(selectedMood.query, 15, controller.signal)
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
  }, [selectedMood]);

  return (
    <div className="space-y-8">
      <PageHeader
        title="Browse"
        subtitle="Editorial playlists, Spatial Audio spotlights, and mood collections."
      />

      {/* Mood & Genre Grid with Artwork */}
      {artLoading && Object.keys(artMap).length === 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3.5">
          {Array.from({ length: 10 }).map((_, i) => (
            <Skeleton key={i} className="aspect-[16/10] w-full rounded-xl" />
          ))}
        </div>
      ) : (
        <section className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3.5">
          {CURATED_MOODS.slice(0, 10).map((mood) => {
            const active = mood.id === selectedMood.id;
            const art = artMap[mood.id];
            return (
              <button
                key={mood.id}
                type="button"
                data-focusable
                onClick={() => setSelectedMood(mood)}
                className={`relative overflow-hidden rounded-xl aspect-[16/10] p-3.5 flex items-end text-left bg-gradient-to-br ${mood.gradient} text-white shadow-md transition ${
                  active ? "ring-2 ring-white scale-[1.02]" : "opacity-90 hover:opacity-100"
                }`}
              >
                {art && (
                  <div className="absolute inset-0 pointer-events-none">
                    <Artwork
                      urls={[directFromProxy(art), art]}
                      alt={mood.title}
                      className="w-full h-full object-cover mix-blend-luminosity opacity-50"
                      fallback={null}
                    />
                  </div>
                )}
                <div
                  aria-hidden="true"
                  className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent pointer-events-none"
                />
                <span className={`relative z-10 font-bold sf-display drop-shadow ${isTvMode ? "text-lg" : "text-sm"}`}>
                  {mood.title}
                </span>
              </button>
            );
          })}
        </section>
      )}

      {/* Selected Editorial Shelf */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className={`font-bold sf-display ${isTvMode ? "text-2xl" : "text-xl"}`}>
            {selectedMood.title}
          </h2>
          <span className="text-xs text-zinc-500">{tracks.length} tracks</span>
        </div>

        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <SkeletonCard key={i} />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
            {tracks.map((track) => (
              <TrackCard key={track.id} track={track} queue={tracks} source="album" />
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
