import React, { useEffect, useMemo, useState } from "react";
import { Play, UserRound } from "lucide-react";
import { usePlayer } from "../context/PlayerContext";
import { getTopArtists, getTopGenres } from "../engine/tasteEngine";
import { fetchCategoryArtworks, fetchRecommendations, searchSongs } from "../services/api";
import type { ArtistItem, RecommendationsResponse, Track } from "../types/music";
import { Artwork } from "../components/common/Artwork";
import { TrackCard } from "../components/common/TrackCard";

export const HomeView: React.FC = () => {
  const { recentlyPlayed, openCollection, openArtist, playTrack, tasteProfile } = usePlayer();
  const [madeForYou, setMadeForYou] = useState<Track[]>([]);
  const [recs, setRecs] = useState<RecommendationsResponse>({
    relatedArtists: [],
    tracks: [],
  });
  const [artMap, setArtMap] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);

  const topArtists = useMemo(() => getTopArtists(tasteProfile, 5), [tasteProfile]);
  const topGenres = useMemo(() => getTopGenres(tasteProfile, 3), [tasteProfile]);
  const primaryArtist = topArtists[0];
  const artistsKey = topArtists.map((a) => a.name).join(",");

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    Promise.all([
      fetchCategoryArtworks(controller.signal),
      fetchRecommendations(
        topArtists.map((a) => a.name),
        primaryArtist?.artistId,
        topGenres,
        controller.signal,
      ).catch(() => ({ relatedArtists: [], tracks: [] })),
      searchSongs("Daft Punk Tame Impala Frank Ocean", 10, controller.signal).catch(() => []),
    ]).then(([arts, recData, fallbackMix]) => {
      if (controller.signal.aborted) return;
      setArtMap(arts);
      setRecs(recData);
      setMadeForYou(recData.tracks.length > 0 ? recData.tracks : fallbackMix);
      setLoading(false);
    });
    return () => {
      controller.abort();
    };
  }, [artistsKey, primaryArtist?.artistId]);

  const stationTitle = primaryArtist
    ? `${primaryArtist.name}'s Station`
    : "Discovery Station";
  const featuringArtistName = primaryArtist?.name || "Tainy & Friends";
  const featuringMainArt =
    primaryArtist?.artworkUrl ||
    recs.tracks[0]?.proxiedArtworkUrl ||
    artMap["midnight-euphoria"];
  const related1 = recs.relatedArtists[0];
  const related2 = recs.relatedArtists[1];

  return (
    <div className="space-y-10">
      {/* Apple Music Home Header + Hairline */}
      <div className="pb-3 border-b border-black/10 dark:border-white/10">
        <h1 className="text-3xl sm:text-4xl font-bold sf-display">Home</h1>
      </div>

      {/* Top Picks — 4 Portrait Cards matching Apple Music Home */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold sf-display">Top Picks</h2>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
          {/* Card 1: Personal Station (Red Concentric Apple Music Radio Design) */}
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 truncate">
              Made for You
            </p>
            <button
              type="button"
              onClick={() => {
                if (madeForYou.length > 0) {
                  void playTrack(madeForYou[0], madeForYou);
                } else {
                  openCollection({
                    id: "personal-station",
                    badge: "MADE FOR YOU",
                    title: stationTitle,
                    subtitle: "Personalized radio mix tuned to your listening taste.",
                    query: primaryArtist?.name || "Sabrina Carpenter The Weeknd",
                    gradient: "from-[#FA243C] to-[#b51128]",
                  });
                }
              }}
              className="group relative w-full aspect-[3/4] rounded-2xl overflow-hidden shadow-lg bg-gradient-to-b from-[#FF2D55] via-[#FA243C] to-[#C8162E] text-white flex flex-col justify-between text-center hover:scale-[1.015] active:scale-[0.985] transition-transform"
            >
              {/* Top Music mark */}
              <div className="flex justify-end px-3.5 pt-3 relative z-10">
                <span className="text-xs font-bold tracking-tight text-white/95">
                  Music
                </span>
              </div>

              {/* Concentric Radio Circles + Play Icon */}
              <div className="relative flex-1 flex items-center justify-center">
                <div className="w-24 h-24 sm:w-40 sm:h-40 rounded-full bg-white/15 flex items-center justify-center">
                  <div className="w-16 h-16 sm:w-28 sm:h-28 rounded-full bg-white/15 flex items-center justify-center">
                    <div className="w-10 h-10 sm:w-16 sm:h-16 rounded-full bg-white/25 flex items-center justify-center group-hover:scale-105 transition-transform">
                      <Play className="w-4 h-4 sm:w-7 sm:h-7 fill-white text-white ml-0.5" />
                    </div>
                  </div>
                </div>
              </div>

              {/* Bottom Tinted Strip */}
              <div className="relative z-10 px-3 py-3.5 bg-black/20 backdrop-blur-sm">
                <p className="text-xs sm:text-sm font-semibold truncate">{stationTitle}</p>
              </div>
            </button>
          </div>

          {/* Card 2: Top Charts This Week */}
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 truncate">
              Top Charts
            </p>
            <button
              type="button"
              onClick={() =>
                openCollection({
                  id: "top-week",
                  badge: "TOP CHARTS · THIS WEEK",
                  title: "Top Hits This Week",
                  subtitle: "The biggest global songs streaming right now.",
                  query: "Sabrina Carpenter Billie Eilish Bruno Mars Lady Gaga",
                  gradient: "from-zinc-800 to-black",
                  coverUrl: artMap["top-week"],
                })
              }
              className="group relative w-full aspect-[3/4] rounded-2xl overflow-hidden shadow-lg bg-zinc-900 text-white flex flex-col justify-end text-center hover:scale-[1.015] active:scale-[0.985] transition-transform"
            >
              {artMap["top-week"] && (
                <Artwork
                  urls={[artMap["top-week"]]}
                  alt="Top Hits This Week"
                  className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                  fallback={null}
                />
              )}
              <div className="relative z-10 px-3 py-3.5 bg-gradient-to-t from-black/90 via-black/70 to-black/35 backdrop-blur-md">
                <p className="text-xs sm:text-sm font-semibold truncate">
                  Top Hits This Week
                </p>
                <p className="text-[11px] text-white/75 truncate">Global Essentials · 2026</p>
              </div>
            </button>
          </div>

          {/* Card 3: Top Hits This Month / Genre Pick */}
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 truncate">
              {topGenres[0] ? `For ${topGenres[0]} Fans` : "Recently Added"}
            </p>
            <button
              type="button"
              onClick={() =>
                openCollection({
                  id: "top-month",
                  badge: "TOP CHARTS · THIS MONTH",
                  title: topGenres[0] ? `${topGenres[0]} Essentials` : "Top Hits This Month",
                  subtitle: "Standout tracks and defining albums this month.",
                  query: topGenres[0]
                    ? `${topGenres[0]} top hits`
                    : "The Weeknd Kendrick Lamar SZA Taylor Swift",
                  gradient: "from-amber-900 to-zinc-950",
                  coverUrl: artMap["top-month"],
                })
              }
              className="group relative w-full aspect-[3/4] rounded-2xl overflow-hidden shadow-lg bg-zinc-900 text-white flex flex-col justify-end text-center hover:scale-[1.015] active:scale-[0.985] transition-transform"
            >
              {artMap["top-month"] && (
                <Artwork
                  urls={[artMap["top-month"]]}
                  alt="Top Hits This Month"
                  className="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                  fallback={null}
                />
              )}
              <div className="relative z-10 px-3 py-3.5 bg-gradient-to-t from-black/90 via-black/70 to-black/35 backdrop-blur-md">
                <p className="text-xs sm:text-sm font-semibold truncate">
                  {topGenres[0] ? `${topGenres[0]} Spotlight` : "Top Hits This Month"}
                </p>
                <p className="text-[11px] text-white/75 truncate">Curated Mix</p>
              </div>
            </button>
          </div>

          {/* Card 4: Featuring <Artist> & Similar Artists Station */}
          <div className="space-y-1.5">
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 truncate">
              Featuring {featuringArtistName}
            </p>
            <button
              type="button"
              onClick={() => {
                if (primaryArtist?.artistId) {
                  openArtist({
                    id: primaryArtist.artistId,
                    name: primaryArtist.name,
                    artworkUrl: primaryArtist.artworkUrl,
                  });
                } else {
                  openCollection({
                    id: "similar-station",
                    badge: "ARTIST STATION",
                    title: `${featuringArtistName} & Similar`,
                    subtitle: "Artists and tracks inspired by what you play most.",
                    query: featuringArtistName,
                    gradient: "from-stone-700 to-zinc-900",
                    coverUrl: featuringMainArt,
                  });
                }
              }}
              className="group relative w-full aspect-[3/4] rounded-2xl overflow-hidden shadow-lg bg-gradient-to-b from-[#6B5A52] via-[#53463F] to-[#3A302B] text-white flex flex-col justify-between text-center hover:scale-[1.015] active:scale-[0.985] transition-transform"
            >
              <div className="flex justify-end px-3.5 pt-3 relative z-10">
                <span className="text-xs font-bold tracking-tight text-white/95">
                  Music
                </span>
              </div>

              {/* Circular Artist Collage */}
              <div className="relative flex-1 flex items-center justify-center px-3">
                <div className="relative w-20 h-20 sm:w-32 sm:h-32">
                  <div className="w-full h-full rounded-full overflow-hidden bg-zinc-800 shadow-2xl ring-2 ring-white/25 flex items-center justify-center">
                    <Artwork
                      urls={[featuringMainArt]}
                      alt={featuringArtistName}
                      className="w-full h-full object-cover"
                      fallback={<UserRound className="w-8 h-8 sm:w-12 sm:h-12 text-white/50" />}
                    />
                  </div>

                  {(related1?.artworkUrl || related1?.proxiedArtworkUrl) && (
                    <div className="w-7 h-7 sm:w-11 sm:h-11 rounded-full overflow-hidden ring-2 ring-white/40 shadow-lg absolute -top-1 -left-1.5 sm:-left-2 bg-zinc-800">
                      <Artwork
                        urls={[related1.artworkUrl, related1.proxiedArtworkUrl]}
                        alt={related1.name}
                        className="w-full h-full object-cover"
                        fallback={null}
                      />
                    </div>
                  )}
                  {(related2?.artworkUrl || related2?.proxiedArtworkUrl) && (
                    <div className="w-8 h-8 sm:w-12 sm:h-12 rounded-full overflow-hidden ring-2 ring-white/40 shadow-lg absolute -bottom-1 -right-1.5 sm:-right-2 bg-zinc-800">
                      <Artwork
                        urls={[related2.artworkUrl, related2.proxiedArtworkUrl]}
                        alt={related2.name}
                        className="w-full h-full object-cover"
                        fallback={null}
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="relative z-10 px-3 py-3.5 bg-black/25 backdrop-blur-sm">
                <p className="text-xs sm:text-sm font-semibold truncate">
                  {featuringArtistName} &amp; Similar
                </p>
              </div>
            </button>
          </div>
        </div>
      </section>

      {/* Recently Played */}
      {recentlyPlayed.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-lg font-bold sf-display">Recently Played</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
            {recentlyPlayed.slice(0, 6).map((track) => (
              <TrackCard key={`recent-${track.id}`} track={track} queue={recentlyPlayed} />
            ))}
          </div>
        </section>
      )}

      {/* Personalized Recommendations */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between">
          <h2 className="text-lg font-bold sf-display">
            {primaryArtist ? `More Like ${primaryArtist.name}` : "Made For You"}
          </h2>
          {primaryArtist && (
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              Based on your listening
            </span>
          )}
        </div>

        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="space-y-2">
                <div className="aspect-square rounded-xl bg-zinc-200 dark:bg-zinc-900 animate-pulse" />
                <div className="h-3.5 w-3/4 rounded bg-zinc-200 dark:bg-zinc-900 animate-pulse" />
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4">
            {madeForYou.slice(0, 10).map((track) => (
              <TrackCard key={`rec-${track.id}`} track={track} queue={madeForYou} />
            ))}
          </div>
        )}
      </section>

      {/* Similar Artists Recommended from Taste Profile */}
      {recs.relatedArtists.length > 0 && (
        <section className="space-y-4">
          <h2 className="text-lg font-bold sf-display">
            Artists Similar to {primaryArtist?.name ?? "Your Favorites"}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-4">
            {recs.relatedArtists.slice(0, 6).map((artist: ArtistItem) => {
              return (
                <button
                  key={`sim-${artist.id}`}
                  type="button"
                  onClick={() => openArtist(artist)}
                  className="group text-center flex flex-col items-center gap-2 focus:outline-none"
                >
                  <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-full overflow-hidden bg-zinc-200 dark:bg-[#1C1C1E] shadow-md group-hover:scale-[1.03] transition-transform flex items-center justify-center">
                    <Artwork
                      urls={[artist.artworkUrl, artist.proxiedArtworkUrl]}
                      alt={artist.name}
                      className="w-full h-full object-cover"
                      fallback={<UserRound className="w-8 h-8 text-zinc-500" />}
                    />
                  </div>
                  <p className="text-xs font-semibold truncate w-full group-hover:text-[#FA243C] dark:group-hover:text-[#FA2D48] transition-colors">
                    {artist.name}
                  </p>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
};
