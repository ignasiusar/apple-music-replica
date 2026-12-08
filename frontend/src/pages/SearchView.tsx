import React, { useEffect, useState } from "react";
import { ChevronRight, Clock, Search, Trash2, UserRound, X } from "lucide-react";
import { usePlayer } from "../context/PlayerContext";
import { CURATED_MOODS, fetchCategoryArtworks, searchUnified } from "../services/api";
import type { Album, ArtistItem, Track, UnifiedSearchResponse } from "../types/music";
import { TrackCard, TrackRow } from "../components/common/TrackCard";

const RECENT_SEARCH_KEY = "appmus_recent_searches_v2";

type RecentEntry =
  | { key: string; kind: "query"; term: string; artworkUrl?: string }
  | { key: string; kind: "artist"; artist: ArtistItem }
  | { key: string; kind: "song"; track: Track };

function loadRecentSearches(): RecentEntry[] {
  try {
    const raw = window.localStorage.getItem(RECENT_SEARCH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveRecentSearches(items: RecentEntry[]): void {
  try {
    window.localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(items.slice(0, 10)));
  } catch {
    // Ignore storage error
  }
}

export const SearchView: React.FC = () => {
  const { openCollection, openArtist, playTrack } = usePlayer();
  const [query, setQuery] = useState("");
  const [data, setData] = useState<UnifiedSearchResponse | null>(null);
  const [categoryArt, setCategoryArt] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [recentSearches, setRecentSearches] = useState<RecentEntry[]>(() =>
    loadRecentSearches(),
  );

  useEffect(() => {
    let active = true;
    fetchCategoryArtworks().then((arts) => {
      if (active) setCategoryArt(arts);
    });
    return () => {
      active = false;
    };
  }, []);

  const pushRecentEntry = (entry: RecentEntry) => {
    setRecentSearches((prev) => {
      const next = [entry, ...prev.filter((item) => item.key !== entry.key)].slice(0, 8);
      saveRecentSearches(next);
      return next;
    });
  };

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setData(null);
      return;
    }

    let latestArt: string | undefined;
    const searchTimer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await searchUnified(trimmed);
        setData(res);
        latestArt =
          res.artists[0]?.proxiedArtworkUrl ||
          res.artists[0]?.artworkUrl ||
          res.songs[0]?.proxiedArtworkUrl ||
          res.songs[0]?.artworkUrl;
      } catch {
        setData({ topResult: null, artists: [], albums: [], songs: [] });
      } finally {
        setLoading(false);
      }
    }, 280);

    const historyTimer =
      trimmed.length >= 2
        ? window.setTimeout(() => {
            pushRecentEntry({
              key: `query:${trimmed.toLowerCase()}`,
              kind: "query",
              term: trimmed,
              artworkUrl: latestArt,
            });
          }, 1200)
        : null;

    return () => {
      window.clearTimeout(searchTimer);
      if (historyTimer !== null) window.clearTimeout(historyTimer);
    };
  }, [query]);

  const recordArtistSearch = (artist: ArtistItem) => {
    pushRecentEntry({
      key: `artist:${artist.id}`,
      kind: "artist",
      artist,
    });
  };

  const recordSongSearch = (track: Track) => {
    pushRecentEntry({
      key: `song:${track.id}`,
      kind: "song",
      track,
    });
  };

  const deleteRecentEntry = (e: React.MouseEvent, key: string) => {
    e.stopPropagation();
    setRecentSearches((prev) => {
      const next = prev.filter((item) => item.key !== key);
      saveRecentSearches(next);
      return next;
    });
  };

  const clearAllRecent = () => {
    setRecentSearches([]);
    saveRecentSearches([]);
  };

  const handleOpenArtist = (artist: ArtistItem) => {
    recordArtistSearch(artist);
    openArtist(artist);
  };

  const handleOpenAlbum = (album: Album & { source?: string }) => {
    openCollection({
      id: `album-${album.id}`,
      badge: "ALBUM",
      title: album.title,
      subtitle: `${album.artist}${album.releaseDate ? ` · ${album.releaseDate.slice(0, 4)}` : ""}`,
      query: `${album.artist} ${album.title}`,
      gradient: "from-zinc-800 to-black",
      albumId: album.id,
      albumSource: album.source === "ytmusic" ? "ytmusic" : "itunes",
      coverUrl: album.artworkUrlHD || album.proxiedArtworkUrl || album.artworkUrl,
    });
  };

  const handleOpenCategory = (cat: (typeof CURATED_MOODS)[number]) => {
    openCollection({
      id: `cat-${cat.id}`,
      badge: "BROWSE CATEGORY",
      title: cat.title,
      subtitle: `Curated ${cat.title} tracks and essentials.`,
      query: cat.query,
      gradient: cat.gradient,
      coverUrl: categoryArt[cat.id],
    });
  };

  const hasResults =
    data &&
    (data.songs.length > 0 || data.artists.length > 0 || data.albums.length > 0);

  return (
    <div className="space-y-8">
      {/* Apple Music Web Centered Pill Search Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = query.trim();
          if (trimmed.length >= 2) {
            const art =
              data?.artists[0]?.proxiedArtworkUrl ||
              data?.songs[0]?.proxiedArtworkUrl;
            pushRecentEntry({
              key: `query:${trimmed.toLowerCase()}`,
              kind: "query",
              term: trimmed,
              artworkUrl: art,
            });
          }
        }}
        className="flex justify-center pt-1"
      >
        <div className="relative w-full max-w-md">
          <Search className="w-4 h-4 text-zinc-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            inputMode="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            aria-label="Search Apple Music"
            className="w-full pl-10 pr-10 py-2 rounded-full bg-zinc-100 dark:bg-[#1C1C1E] border border-black/10 dark:border-white/15 text-base sm:text-sm text-zinc-900 dark:text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-sky-500/75 focus:border-transparent transition"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear search"
              className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-zinc-300/80 dark:bg-white/15 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-400/80 dark:hover:bg-white/25 flex items-center justify-center transition"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </form>

      {!query.trim() ? (
        <div className="space-y-8">
          {/* Recently Searched Section (with images, per-item Delete & Clear All) */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold sf-display">Recently Searched</h2>
              {recentSearches.length > 0 && (
                <button
                  type="button"
                  onClick={clearAllRecent}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#FA243C] dark:text-[#FA2D48] hover:underline"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
              )}
            </div>

            {recentSearches.length === 0 ? (
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                No recent searches yet. Search for a song, artist, or album above.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                {recentSearches.map((entry) => {
                  if (entry.kind === "artist") {
                    const art =
                      entry.artist.proxiedArtworkUrl || entry.artist.artworkUrl;
                    return (
                      <div
                        key={entry.key}
                        onClick={() => handleOpenArtist(entry.artist)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") handleOpenArtist(entry.artist);
                        }}
                        className="group relative flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-zinc-100 dark:bg-[#1C1C1E] border border-black/5 dark:border-white/[0.07] hover:bg-zinc-200/80 dark:hover:bg-[#262629] transition cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-full overflow-hidden bg-zinc-700 shrink-0 flex items-center justify-center">
                            {art ? (
                              <img
                                src={art}
                                alt={entry.artist.name}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <UserRound className="w-5 h-5 text-white/60" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold truncate">{entry.artist.name}</p>
                            <p className="text-xs text-zinc-500 dark:text-zinc-400">Artist</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => deleteRecentEntry(e, entry.key)}
                          aria-label={`Delete ${entry.artist.name} from search history`}
                          className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/10 dark:hover:bg-white/10 transition shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  }

                  if (entry.kind === "song") {
                    const art =
                      entry.track.proxiedArtworkUrl || entry.track.artworkUrl;
                    return (
                      <div
                        key={entry.key}
                        onClick={() => void playTrack(entry.track)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") void playTrack(entry.track);
                        }}
                        className="group relative flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-zinc-100 dark:bg-[#1C1C1E] border border-black/5 dark:border-white/[0.07] hover:bg-zinc-200/80 dark:hover:bg-[#262629] transition cursor-pointer"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-lg overflow-hidden bg-zinc-700 shrink-0">
                            {art && (
                              <img
                                src={art}
                                alt={entry.track.title}
                                className="w-full h-full object-cover"
                              />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold truncate">{entry.track.title}</p>
                            <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                              Song · {entry.track.artist}
                            </p>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => deleteRecentEntry(e, entry.key)}
                          aria-label={`Delete ${entry.track.title} from search history`}
                          className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/10 dark:hover:bg-white/10 transition shrink-0"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  }

                  return (
                    <div
                      key={entry.key}
                      onClick={() => setQuery(entry.term)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") setQuery(entry.term);
                      }}
                      className="group relative flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-zinc-100 dark:bg-[#1C1C1E] border border-black/5 dark:border-white/[0.07] hover:bg-zinc-200/80 dark:hover:bg-[#262629] transition cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-lg overflow-hidden bg-zinc-200 dark:bg-white/10 shrink-0 flex items-center justify-center text-zinc-500 dark:text-zinc-300">
                          {entry.artworkUrl ? (
                            <img
                              src={entry.artworkUrl}
                              alt={entry.term}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Clock className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold truncate">{entry.term}</p>
                          <p className="text-xs text-zinc-500 dark:text-zinc-400">Search</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => deleteRecentEntry(e, entry.key)}
                        aria-label={`Delete ${entry.term} from search history`}
                        className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-black/10 dark:hover:bg-white/10 transition shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Apple Music Web 5-Column Browse Categories with Real Duotone Artwork */}
          <section className="space-y-3">
            <h2 className="text-base font-bold sf-display">Browse Categories</h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
              {CURATED_MOODS.map((tile) => {
                const art = categoryArt[tile.id];
                return (
                  <button
                    key={tile.id}
                    type="button"
                    onClick={() => handleOpenCategory(tile)}
                    className={`relative overflow-hidden rounded-xl aspect-[16/10] p-3.5 flex items-end text-left bg-gradient-to-br ${tile.gradient} text-white shadow-md hover:scale-[1.02] active:scale-[0.98] transition-transform group`}
                  >
                    {art && (
                      <img
                        src={art}
                        alt={tile.title}
                        loading="lazy"
                        className="absolute inset-0 w-full h-full object-cover object-center mix-blend-luminosity opacity-55 group-hover:scale-105 transition-transform duration-300 pointer-events-none"
                      />
                    )}
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-black/10 pointer-events-none"
                    />
                    <span className="relative z-10 text-sm font-bold sf-display drop-shadow">
                      {tile.title}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      ) : loading ? (
        <div className="space-y-3">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="h-14 rounded-xl bg-zinc-100 dark:bg-zinc-900 animate-pulse" />
          ))}
        </div>
      ) : !hasResults ? (
        <p className="text-sm text-zinc-500 py-8 text-center">
          No results found for "{query}".
        </p>
      ) : (
        <div className="space-y-9">
          {/* Top Result + Top Songs Split */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {data.topResult && (
              <div className="lg:col-span-1 space-y-3">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">
                  Top Result
                </h2>
                {data.topResult.kind === "artist" ? (
                  <button
                    type="button"
                    onClick={() => handleOpenArtist(data.topResult!.item as ArtistItem)}
                    className="w-full max-w-[280px] p-5 rounded-2xl bg-zinc-100/90 dark:bg-[#1C1C1E] text-left hover:opacity-95 transition flex flex-col gap-4 group"
                  >
                    <div className="w-24 h-24 rounded-full overflow-hidden bg-zinc-300 dark:bg-zinc-800 flex items-center justify-center shadow-md">
                      {(data.topResult.item as ArtistItem).proxiedArtworkUrl ||
                      (data.topResult.item as ArtistItem).artworkUrl ? (
                        <img
                          src={
                            (data.topResult.item as ArtistItem).proxiedArtworkUrl ||
                            (data.topResult.item as ArtistItem).artworkUrl
                          }
                          alt={(data.topResult.item as ArtistItem).name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <UserRound className="w-10 h-10 text-zinc-500" />
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-lg font-bold sf-display truncate">
                          {(data.topResult.item as ArtistItem).name}
                        </p>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">Artist</p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-zinc-400 group-hover:translate-x-0.5 transition-transform shrink-0" />
                    </div>
                  </button>
                ) : (
                  <div
                    onClick={() => recordSongSearch(data.topResult!.item as Track)}
                    className="p-4 rounded-2xl bg-zinc-100/90 dark:bg-[#1C1C1E] max-w-[260px]"
                  >
                    <TrackCard
                      track={data.topResult.item as Track}
                      queue={data.songs}
                      subtitle={`${(data.topResult.item as Track).artist} · Song`}
                    />
                  </div>
                )}
              </div>
            )}

            <div className="lg:col-span-2 min-w-0 space-y-1">
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">
                  Songs
                </h2>
                <span className="text-xs text-zinc-500">{data.songs.length} tracks</span>
              </div>
              {data.songs.slice(0, 6).map((track, idx) => (
                <div key={track.id} onClick={() => recordSongSearch(track)}>
                  <TrackRow track={track} index={idx} queue={data.songs} />
                </div>
              ))}
            </div>
          </div>

          {/* Artists Section */}
          {data.artists.length > 0 && (
            <section className="space-y-4">
              <h2 className="text-xl font-bold sf-display">Artists</h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-4">
                {data.artists.map((artist) => {
                  const art = artist.proxiedArtworkUrl || artist.artworkUrl;
                  return (
                    <button
                      key={artist.id}
                      type="button"
                      onClick={() => handleOpenArtist(artist)}
                      className="group text-center flex flex-col items-center gap-2.5 focus:outline-none"
                    >
                      <div className="w-24 h-24 sm:w-32 sm:h-32 rounded-full overflow-hidden bg-zinc-200 dark:bg-[#1C1C1E] shadow-md flex items-center justify-center group-hover:scale-[1.03] transition-transform">
                        {art ? (
                          <img
                            src={art}
                            alt={artist.name}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-2xl font-bold text-zinc-500 dark:text-zinc-400 sf-display">
                            {artist.name.slice(0, 2).toUpperCase()}
                          </span>
                        )}
                      </div>
                      <div className="w-full min-w-0">
                        <p className="text-sm font-medium truncate group-hover:text-[#FA243C] dark:group-hover:text-[#FA2D48] transition-colors">
                          {artist.name}
                        </p>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                          {artist.genre || "Artist"}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Albums Section */}
          {data.albums.length > 0 && (
            <section className="space-y-4">
              <h2 className="text-xl font-bold sf-display">Albums</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 gap-4">
                {data.albums.slice(0, 6).map((album) => {
                  const art = album.artworkUrlHD || album.proxiedArtworkUrl || album.artworkUrl;
                  return (
                    <button
                      key={album.id}
                      type="button"
                      onClick={() => handleOpenAlbum(album)}
                      className="group text-left w-full focus:outline-none"
                    >
                      <div className="aspect-square rounded-xl overflow-hidden bg-zinc-200 dark:bg-zinc-900 shadow-md">
                        {art ? (
                          <img
                            src={art}
                            alt={album.title}
                            loading="lazy"
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                          />
                        ) : (
                          <div className="w-full h-full bg-zinc-800" />
                        )}
                      </div>
                      <p className="mt-2 text-sm font-medium truncate">{album.title}</p>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                        {album.artist}
                      </p>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* More Songs */}
          {data.songs.length > 6 && (
            <section className="space-y-1">
              <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400 mb-2">
                More Songs
              </h2>
              {data.songs.slice(6).map((track, idx) => (
                <div key={track.id} onClick={() => recordSongSearch(track)}>
                  <TrackRow track={track} index={idx + 6} queue={data.songs} />
                </div>
              ))}
            </section>
          )}
        </div>
      )}
    </div>
  );
};
