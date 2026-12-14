import React, { useEffect, useMemo, useState } from "react";
import { ChevronRight, Play, UserRound } from "lucide-react";
import { APP_NAME } from "../config/brand";
import { usePlayer } from "../context/PlayerContext";
import { getTopArtists, getTopGenres } from "../engine/tasteEngine";
import { fetchCategoryArtworks, fetchRecommendations, searchSongs } from "../services/api";
import type { ArtistItem, RecommendationsResponse, Track } from "../types/music";
import { directFromProxy } from "../utils/artwork";
import { Artwork } from "../components/common/Artwork";
import { PageHeader } from "../components/common/PageHeader";
import { SkeletonCard } from "../components/common/Skeleton";
import { TrackCard } from "../components/common/TrackCard";

export const HomeView: React.FC = () => {
  const {
    recentlyPlayed,
    openCollection,
    openArtist,
    openHistoryPage,
    playTrack,
    tasteProfile,
    isTvMode,
  } = usePlayer();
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
    const excludeRecent = recentlyPlayed.slice(0, 20).map((t) => t.id);

    Promise.all([
      fetchCategoryArtworks(controller.signal),
      fetchRecommendations(
        topArtists.map((a) => a.name),
        primaryArtist?.artistId,
        topGenres,
        controller.signal,
        excludeRecent,
      ).catch(() => ({ relatedArtists: [], tracks: [] })),
      topArtists.length === 0
        ? searchSongs("Global Top Hits", 10, controller.signal).catch(() => [])
        : Promise.resolve([]),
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
  const featuringArtistName = primaryArtist?.name || "Featured Mix";
  const featuringMainArt =
    primaryArtist?.artworkUrl ||
    recs.tracks[0]?.artworkUrl ||
    recs.tracks[0]?.proxiedArtworkUrl ||
    madeForYou[0]?.artworkUrl ||
    madeForYou[0]?.proxiedArtworkUrl ||
    artMap["midnight-euphoria"];
  const related1 = recs.relatedArtists[0];
  const related2 = recs.relatedArtists[1];

  const topWeekArt =
    artMap["top-week"] ||
    madeForYou[0]?.artworkUrl ||
    madeForYou[0]?.proxiedArtworkUrl ||
    recentlyPlayed[0]?.artworkUrl;
  const topMonthArt =
    artMap["top-month"] ||
    madeForYou[1]?.artworkUrl ||
    madeForYou[1]?.proxiedArtworkUrl ||
    recentlyPlayed[1]?.artworkUrl ||
    artMap["hits"];
  const discoveryArt =
    madeForYou[0]?.artworkUrl ||
    madeForYou[0]?.proxiedArtworkUrl ||
    artMap["electronic-horizons"];

  return (
    <div className="space-y-9">
      <PageHeader title="Listen Now" />

      {/* Top Picks — 4 Portrait Cards matching reference (TV renders horizontal row of big cards) */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className={`font-bold sf-display ${isTvMode ? "text-2xl" : "text-xl"}`}>
              Top Picks
            </h2>
            {!isTvMode && (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">Made for You</p>
            )}
          </div>
        </div>

        <div
          className={
            isTvMode
              ? "flex gap-5 overflow-x-auto no-scrollbar py-4 px-3 -mx-3"
              : "grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5"
          }
        >
          {/* Card 1: Personal Discovery Station */}
          <div className={isTvMode ? "w-[240px] shrink-0 space-y-2" : "space-y-1.5"}>
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 truncate">
              {primaryArtist ? "Picked for You" : "Made for You"}
            </p>
            <button
              type="button"
              data-focusable
              onClick={() => {
                if (madeForYou.length > 0) {
                  void playTrack(madeForYou[0], madeForYou, false, 0, "radio");
                } else {
                  openCollection({
                    id: "discovery-station",
                    badge: `${APP_NAME.toUpperCase()} STATION`,
                    title: stationTitle,
                    subtitle: "Infinite personalized station tailored to your listening.",
                    query: primaryArtist ? primaryArtist.name : "Tame Impala Daft Punk Frank Ocean",
                    gradient: "from-emerald-800 to-emerald-950",
                  });
                }
              }}
              className={`group relative w-full ${
                isTvMode ? "aspect-square" : "aspect-square sm:aspect-[3/4]"
              } rounded-2xl overflow-hidden shadow-lg bg-gradient-to-b from-[#043627] via-[#075C41] to-[#022117] text-white flex flex-col justify-between text-center hover:scale-[1.015] active:scale-[0.985] transition-transform`}
            >
              {discoveryArt && (
                <div className="absolute inset-0 opacity-30 pointer-events-none">
                  <Artwork
                    urls={[directFromProxy(discoveryArt), discoveryArt]}
                    alt={stationTitle}
                    className="w-full h-full object-cover"
                    fallback={null}
                  />
                </div>
              )}
              <div className="relative z-10 flex items-center justify-between px-3.5 pt-3">
                <span className="text-[11px] font-bold tracking-tight text-white/95">
                  {APP_NAME}
                </span>
              </div>

              <div className="relative z-10 flex-1 flex items-center justify-center">
                <div className="w-24 h-24 sm:w-36 sm:h-36 rounded-full border border-emerald-300/25 flex items-center justify-center">
                  <div className="w-16 h-16 sm:w-24 sm:h-24 rounded-full border border-emerald-300/30 flex items-center justify-center">
                    <span className="w-10 h-10 sm:w-14 sm:h-14 rounded-full bg-white text-emerald-950 flex items-center justify-center shadow-2xl group-hover:scale-105 transition-transform">
                      <Play className="w-4 h-4 sm:w-6 sm:h-6 fill-current ml-0.5" />
                    </span>
                  </div>
                </div>
              </div>

              <div className="relative z-10 px-3 py-3 bg-gradient-to-t from-black/80 via-black/45 to-transparent">
                <p className="text-xs sm:text-sm font-semibold truncate">{stationTitle}</p>
                <p className="text-[11px] text-white/75 truncate">Personalized Radio</p>
              </div>
            </button>
          </div>

          {/* Card 2: Top Hits This Week */}
          <div className={isTvMode ? "w-[240px] shrink-0 space-y-2" : "space-y-1.5"}>
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 truncate">
              New Release
            </p>
            <button
              type="button"
              data-focusable
              onClick={() =>
                openCollection({
                  id: "top-week",
                  badge: "TOP CHARTS · THIS WEEK",
                  title: "Top Hits This Week",
                  subtitle: "The biggest global songs streaming right now.",
                  query: "Sabrina Carpenter Billie Eilish Bruno Mars Lady Gaga",
                  gradient: "from-zinc-800 to-black",
                  coverUrl: topWeekArt,
                })
              }
              className={`group relative w-full ${
                isTvMode ? "aspect-square" : "aspect-square sm:aspect-[3/4]"
              } rounded-2xl overflow-hidden shadow-lg bg-zinc-900 text-white flex flex-col justify-end text-center hover:scale-[1.015] active:scale-[0.985] transition-transform`}
            >
              <div className="absolute inset-0">
                <Artwork
                  urls={[directFromProxy(topWeekArt), topWeekArt]}
                  alt="Top Hits This Week"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                  fallback={<div className="w-full h-full bg-gradient-to-br from-rose-700 via-zinc-900 to-black" />}
                />
              </div>
              <div className="relative z-10 px-3 py-3.5 bg-gradient-to-t from-black/95 via-black/75 to-transparent">
                <p className="text-xs sm:text-sm font-semibold truncate">
                  Top Hits This Week
                </p>
                <p className="text-[11px] text-white/75 truncate">Global Essentials</p>
              </div>
            </button>
          </div>

          {/* Card 3: Top Hits This Month / Genre Pick */}
          <div className={isTvMode ? "w-[240px] shrink-0 space-y-2" : "space-y-1.5"}>
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 truncate">
              {topGenres[0] ? `For ${topGenres[0]} Fans` : "For You"}
            </p>
            <button
              type="button"
              data-focusable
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
                  coverUrl: topMonthArt,
                })
              }
              className={`group relative w-full ${
                isTvMode ? "aspect-square" : "aspect-square sm:aspect-[3/4]"
              } rounded-2xl overflow-hidden shadow-lg bg-zinc-900 text-white flex flex-col justify-end text-center hover:scale-[1.015] active:scale-[0.985] transition-transform`}
            >
              <div className="absolute inset-0">
                <Artwork
                  urls={[directFromProxy(topMonthArt), topMonthArt]}
                  alt="Top Hits This Month"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                  fallback={<div className="w-full h-full bg-gradient-to-br from-amber-700 via-zinc-900 to-black" />}
                />
              </div>
              <div className="relative z-10 px-3 py-3.5 bg-gradient-to-t from-black/95 via-black/75 to-transparent">
                <p className="text-xs sm:text-sm font-semibold truncate">
                  {topGenres[0] ? `${topGenres[0]} Spotlight` : "Top Hits This Month"}
                </p>
                <p className="text-[11px] text-white/75 truncate">Curated Mix</p>
              </div>
            </button>
          </div>

          {/* Card 4: Featuring <Artist> & Similar Artists Station */}
          <div className={isTvMode ? "w-[240px] shrink-0 space-y-2" : "space-y-1.5"}>
            <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 truncate">
              Featuring {featuringArtistName}
            </p>
            <button
              type="button"
              data-focusable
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
              className={`group relative w-full ${
                isTvMode ? "aspect-square" : "aspect-square sm:aspect-[3/4]"
              } rounded-2xl overflow-hidden shadow-lg bg-gradient-to-b from-[#6B5A52] via-[#53463F] to-[#3A302B] text-white flex flex-col justify-between text-center hover:scale-[1.015] active:scale-[0.985] transition-transform`}
            >
              <div className="flex justify-end px-3.5 pt-3 relative z-10">
                <span className="text-[11px] font-bold tracking-tight text-white/95">
                  {APP_NAME}
                </span>
              </div>

              <div className="relative flex-1 flex items-center justify-center px-3">
                <div className="relative w-20 h-20 sm:w-32 sm:h-32">
                  <div className="w-full h-full rounded-full overflow-hidden bg-zinc-800 shadow-2xl ring-2 ring-white/25 flex items-center justify-center">
                    <Artwork
                      urls={[directFromProxy(featuringMainArt), featuringMainArt]}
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

              <div className="relative z-10 px-3 py-3 bg-gradient-to-t from-black/75 to-transparent">
                <p className="text-xs sm:text-sm font-semibold truncate">
                  {featuringArtistName} &amp; Similar
                </p>
              </div>
            </button>
          </div>
        </div>
      </section>

      {/* Recently Played (sourced from IndexedDB Play History; clickable header -> History tab) */}
      {recentlyPlayed.length > 0 && (
        <section className="space-y-4">
          <button
            type="button"
            data-focusable
            onClick={openHistoryPage}
            className="inline-flex items-center gap-1.5 group rounded-lg"
          >
            <h2 className={`font-bold sf-display ${isTvMode ? "text-2xl" : "text-lg"}`}>
              Recently Played
            </h2>
            <ChevronRight className="w-4 h-4 text-zinc-400 group-hover:translate-x-0.5 transition-transform" />
          </button>
          <div className={isTvMode ? "flex gap-5 overflow-x-auto no-scrollbar py-4 px-3 -mx-3" : "flex sm:grid sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4 overflow-x-auto sm:overflow-visible no-scrollbar pb-1"}>
            {recentlyPlayed.slice(0, isTvMode ? 12 : 6).map((track) => (
              <div
                key={`recent-${track.id}`}
                className={isTvMode ? "w-[220px] shrink-0" : "w-[148px] sm:w-auto shrink-0"}
              >
                <TrackCard track={track} queue={recentlyPlayed} source="library" />
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Personalized Recommendations */}
      <section className="space-y-4">
        <div className="flex items-baseline justify-between">
          <h2 className={`font-bold sf-display ${isTvMode ? "text-2xl" : "text-lg"}`}>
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
              <SkeletonCard key={i} />
            ))}
          </div>
        ) : (
          <div
            className={
              isTvMode
                ? "flex gap-5 overflow-x-auto no-scrollbar py-4 px-3 -mx-3"
                : "grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4"
            }
          >
            {madeForYou.slice(0, isTvMode ? 14 : 10).map((track) => (
              <div key={`rec-${track.id}`} className={isTvMode ? "w-[220px] shrink-0" : ""}>
                <TrackCard track={track} queue={madeForYou} source="radio" />
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Similar Artists Recommended from Taste Profile */}
      {recs.relatedArtists.length > 0 && (
        <section className="space-y-4">
          <h2 className={`font-bold sf-display ${isTvMode ? "text-2xl" : "text-lg"}`}>
            Artists Similar to {primaryArtist?.name ?? "Your Favorites"}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-4">
            {recs.relatedArtists.slice(0, 6).map((artist: ArtistItem) => (
              <button
                key={`sim-${artist.id}`}
                type="button"
                data-focusable
                onClick={() => openArtist(artist)}
                className="group text-center flex flex-col items-center gap-2 rounded-xl p-1"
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
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
