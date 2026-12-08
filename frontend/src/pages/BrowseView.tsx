import React, { useEffect, useState } from "react";
import { CURATED_MOODS, fetchCategoryArtworks, searchSongs } from "../services/api";
import type { Track } from "../types/music";
import { TrackCard } from "../components/common/TrackCard";

export const BrowseView: React.FC = () => {
  const [selectedMood, setSelectedMood] = useState(CURATED_MOODS[0]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [artMap, setArtMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    fetchCategoryArtworks().then((arts) => {
      if (active) setArtMap(arts);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    searchSongs(selectedMood.query, 15)
      .then((res) => {
        if (active) setTracks(res);
      })
      .catch(() => {
        if (active) setTracks([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedMood]);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl sm:text-4xl font-bold sf-display">Browse</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
          Editorial playlists, Spatial Audio spotlights, and mood collections.
        </p>
      </div>

      {/* Mood & Genre Grid with Artwork */}
      <section className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3.5">
        {CURATED_MOODS.slice(0, 10).map((mood) => {
          const active = mood.id === selectedMood.id;
          const art = artMap[mood.id];
          return (
            <button
              key={mood.id}
              type="button"
              onClick={() => setSelectedMood(mood)}
              className={`relative overflow-hidden rounded-xl aspect-[16/10] p-3.5 flex items-end text-left bg-gradient-to-br ${mood.gradient} text-white shadow-md transition ${
                active ? "ring-2 ring-white scale-[1.02]" : "opacity-90 hover:opacity-100"
              }`}
            >
              {art && (
                <img
                  src={art}
                  alt={mood.title}
                  loading="lazy"
                  className="absolute inset-0 w-full h-full object-cover mix-blend-luminosity opacity-50 pointer-events-none"
                />
              )}
              <div
                aria-hidden="true"
                className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent pointer-events-none"
              />
              <span className="relative z-10 text-sm font-bold sf-display drop-shadow">
                {mood.title}
              </span>
            </button>
          );
        })}
      </section>

      {/* Selected Editorial Shelf */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold sf-display">{selectedMood.title}</h2>
          <span className="text-xs text-zinc-500">{tracks.length} tracks</span>
        </div>

        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="aspect-square rounded-xl bg-zinc-200 dark:bg-zinc-900 animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
            {tracks.map((track) => (
              <TrackCard key={track.id} track={track} queue={tracks} />
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
