import React, { useEffect, useState } from "react";
import {
  ArrowLeft,
  ChevronRight,
  Info,
  MoreHorizontal,
  Play,
  Share,
  Star,
  UserRound,
  X,
} from "lucide-react";
import { usePlayer } from "../context/PlayerContext";
import { DEFAULT_PALETTE, extractPaletteFromImage } from "../engine/colorExtractor";
import { fetchArtistProfile } from "../services/api";
import type { ArtistItem, ArtistProfile, ArtistRelease, PaletteColors } from "../types/music";
import { Artwork } from "../components/common/Artwork";
import { Skeleton, SkeletonTrackRow } from "../components/common/Skeleton";

interface ArtistDetailViewProps {
  artist: ArtistItem;
  onBack: () => void;
}

export const ArtistDetailView: React.FC<ArtistDetailViewProps> = ({ artist, onBack }) => {
  const { playTrack, currentTrack, isPlaying, openCollection } = usePlayer();
  const [profile, setProfile] = useState<ArtistProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [headerPalette, setHeaderPalette] = useState<PaletteColors>(DEFAULT_PALETTE);
  const [showAllSongs, setShowAllSongs] = useState(false);
  const [bioOpen, setBioOpen] = useState(false);
  const [starred, setStarred] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setShowAllSongs(false);
    fetchArtistProfile(artist.id, artist.name, artist.artworkUrl, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setProfile(res);
      })
      .catch((err) => {
        if (!controller.signal.aborted && (err as Error).name !== "AbortError") {
          setProfile({
            id: artist.id,
            name: artist.name,
            albums: [],
            singles: [],
            tracks: [],
          });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [artist.id, artist.name, artist.artworkUrl]);

  const avatarUrls = [
    profile?.avatarUrl,
    profile?.proxiedAvatarUrl,
    artist.artworkUrl,
    artist.proxiedArtworkUrl,
  ];
  const colorAvatarSrc =
    profile?.proxiedAvatarUrl ||
    artist.proxiedArtworkUrl ||
    profile?.avatarUrl ||
    artist.artworkUrl;
  const bannerSrc = profile?.proxiedBannerUrl || profile?.bannerUrl;

  // Dynamically tint the artist header gradient from the artist's portrait/banner
  useEffect(() => {
    const colorSrc = colorAvatarSrc || bannerSrc;
    if (!colorSrc) {
      setHeaderPalette(["#4b4528", "#2d2a1b", "#1c1b15", "#141414", "#6b6137"]);
      return;
    }
    let cancelled = false;
    extractPaletteFromImage(colorSrc).then((pal) => {
      if (!cancelled) setHeaderPalette(pal);
    });
    return () => {
      cancelled = true;
    };
  }, [colorAvatarSrc, bannerSrc]);

  const tracks = profile?.tracks ?? [];
  const visibleSongs = showAllSongs ? tracks : tracks.slice(0, 9);
  const latest = profile?.latestRelease;

  const handleOpenRelease = (release: ArtistRelease) => {
    openCollection({
      id: `album-${release.id}`,
      badge: release.releaseType.toUpperCase(),
      title: release.title,
      subtitle: `${release.artist}${release.year ? ` · ${release.year}` : ""}`,
      query: `${release.artist} ${release.title}`,
      gradient: "from-zinc-800 to-black",
      albumId: release.id,
      albumSource: "ytmusic",
      coverUrl: release.artworkUrlHD || release.proxiedArtworkUrl || release.artworkUrl,
    });
  };

  return (
    <div className="min-h-screen pb-10">
      {/* Full-Bleed Tinted Artist Header + Banner (Apple Music Web Style) */}
      <section
        className="relative overflow-hidden pt-5 pb-10 px-5 sm:px-10 text-white"
        style={{
          background: `linear-gradient(180deg, ${headerPalette[0]}cc 0%, ${headerPalette[1]}66 55%, rgba(11,11,13,0.95) 100%)`,
        }}
      >
        {/* Atmospheric Wide Banner Texture when available */}
        {(profile?.bannerUrl || profile?.proxiedBannerUrl) && (
          <div
            aria-hidden="true"
            className="absolute inset-0 opacity-25 mix-blend-luminosity pointer-events-none"
          >
            <Artwork
              urls={[profile?.bannerUrl, profile?.proxiedBannerUrl]}
              alt=""
              className="w-full h-full object-cover"
              eager
            />
          </div>
        )}
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-black/20 via-black/35 to-[#0b0b0d] pointer-events-none"
        />

        {/* Top Row: Back & Share/More pills */}
        <div className="relative z-10 flex items-center justify-between">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/30 hover:bg-black/45 border border-white/10 text-xs font-semibold text-white/90 transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (navigator.share) {
                  void navigator.share({ title: profile?.name ?? artist.name });
                }
              }}
              aria-label="Share artist"
              className="w-8 h-8 rounded-full bg-black/30 hover:bg-black/45 border border-white/10 flex items-center justify-center text-white/85 transition"
            >
              <Share className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setBioOpen(true)}
              aria-label="More artist info"
              className="w-8 h-8 rounded-full bg-black/30 hover:bg-black/45 border border-white/10 flex items-center justify-center text-white/85 transition"
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Centered Artist Avatar, Name, and Action Buttons */}
        <div className="relative z-10 flex flex-col items-center text-center mt-4">
          <div className="w-40 h-40 sm:w-44 sm:h-44 rounded-full overflow-hidden bg-zinc-800 shadow-[0_20px_50px_rgba(0,0,0,0.55)] ring-1 ring-white/20 flex items-center justify-center">
            <Artwork
              urls={avatarUrls}
              alt={profile?.name ?? artist.name}
              eager
              className="w-full h-full object-cover"
              fallback={<UserRound className="w-16 h-16 text-white/40" />}
            />
          </div>

          <h1 className="mt-5 text-3xl sm:text-5xl font-extrabold sf-display tracking-tight">
            {profile?.name ?? artist.name}
          </h1>

          {(profile?.monthlyListeners || profile?.subscribers) && (
            <p className="mt-1.5 text-xs font-medium text-white/65">
              {[
                profile.monthlyListeners && `${profile.monthlyListeners} monthly listeners`,
                profile.subscribers && `${profile.subscribers} subscribers`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}

          {/* Action Cluster: i  |  Play  |  ☆ */}
          <div className="mt-5 flex items-center justify-center gap-4">
            <button
              type="button"
              onClick={() => setBioOpen(true)}
              aria-label="Artist info"
              className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 border border-white/15 flex items-center justify-center text-white/90 transition"
            >
              <Info className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => tracks.length > 0 && void playTrack(tracks[0], tracks)}
              disabled={tracks.length === 0}
              aria-label="Play top songs"
              className="w-12 h-12 rounded-full bg-white text-black flex items-center justify-center shadow-xl hover:scale-105 active:scale-95 transition disabled:opacity-40"
            >
              <Play className="w-5 h-5 fill-current ml-0.5" />
            </button>

            <button
              type="button"
              onClick={() => setStarred((s) => !s)}
              aria-label="Favorite artist"
              className={`w-9 h-9 rounded-full border flex items-center justify-center transition ${
                starred
                  ? "bg-[#FA2D48]/30 border-[#FA2D48] text-white"
                  : "bg-white/15 hover:bg-white/25 border-white/15 text-white/90"
              }`}
            >
              <Star className={`w-4 h-4 ${starred ? "fill-white" : ""}`} />
            </button>
          </div>
        </div>
      </section>

      {/* Main Content Area */}
      <div className="max-w-6xl mx-auto px-4 sm:px-10 space-y-10 pt-2 overflow-x-hidden">
        {loading ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <Skeleton className="lg:col-span-4 h-44 rounded-2xl" />
            <div className="lg:col-span-8 space-y-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <SkeletonTrackRow key={i} />
              ))}
            </div>
          </div>
        ) : (
          <>
            {/* Latest Release + Top Songs 3-Column Grid */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {latest && (
                <div className="lg:col-span-4 min-w-0 space-y-3">
                  <h2 className="text-base font-bold sf-display">Latest Release</h2>
                  <button
                    type="button"
                    onClick={() => handleOpenRelease(latest)}
                    className="flex items-center gap-4 text-left group w-full min-w-0"
                  >
                    <div className="w-24 h-24 sm:w-32 sm:h-32 rounded-xl overflow-hidden bg-zinc-800 shadow-lg shrink-0">
                      <Artwork
                        urls={[latest.artworkUrl, latest.proxiedArtworkUrl, latest.artworkUrlHD]}
                        alt={latest.title}
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform"
                      />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                        {latest.year || "New"} · {latest.releaseType}
                      </p>
                      <p className="text-sm font-bold leading-snug line-clamp-2 group-hover:text-[#FA243C] dark:group-hover:text-[#FA2D48] transition-colors">
                        {latest.title}
                      </p>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        {latest.releaseType}
                      </p>
                    </div>
                  </button>
                </div>
              )}

              <div className={`${latest ? "lg:col-span-8" : "lg:col-span-12"} min-w-0 space-y-3`}>
                <button
                  type="button"
                  onClick={() => setShowAllSongs((v) => !v)}
                  className="inline-flex items-center gap-1 text-base font-bold sf-display hover:text-[#FA243C] dark:hover:text-[#FA2D48] transition"
                >
                  <span>Top Songs</span>
                  <ChevronRight className="w-4 h-4 text-zinc-400" />
                  <span className="ml-2 text-xs font-normal text-zinc-500">
                    ({tracks.length})
                  </span>
                </button>

                {tracks.length === 0 ? (
                  <p className="text-sm text-zinc-500">No tracks found for this artist.</p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-5 gap-y-1">
                    {visibleSongs.map((track) => {
                      const isCurrent = currentTrack?.id === track.id;
                      return (
                        <button
                          key={track.id}
                          type="button"
                          onClick={() => void playTrack(track, tracks)}
                          className="w-full min-w-0 flex items-center gap-3 py-2 px-2 rounded-lg hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition text-left group overflow-hidden"
                        >
                          <div className="w-11 h-11 rounded-md overflow-hidden bg-zinc-800 shrink-0 relative">
                            <Artwork
                              urls={[track.artworkUrl, track.proxiedArtworkUrl]}
                              alt={track.album}
                              className="w-full h-full object-cover"
                            />
                            {isCurrent && isPlaying && (
                              <span className="absolute inset-0 bg-black/45 flex items-center justify-center text-white text-xs font-bold">
                                ▶
                              </span>
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p
                              className={`text-xs font-semibold truncate ${
                                isCurrent
                                  ? "text-[#FA243C] dark:text-[#FA2D48]"
                                  : "text-zinc-900 dark:text-white"
                              }`}
                            >
                              {track.title}
                            </p>
                            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
                              {track.album}
                              {track.releaseDate ? ` · ${track.releaseDate.slice(0, 4)}` : ""}
                            </p>
                          </div>
                          <MoreHorizontal className="w-4 h-4 text-zinc-400 opacity-0 group-hover:opacity-100 shrink-0" />
                        </button>
                      );
                    })}
                  </div>
                )}

                {tracks.length > 9 && (
                  <button
                    type="button"
                    onClick={() => setShowAllSongs((v) => !v)}
                    className="text-xs font-semibold text-[#FA243C] dark:text-[#FA2D48] hover:underline pt-1"
                  >
                    {showAllSongs ? "Show Top 9" : `See All ${tracks.length} Songs`}
                  </button>
                )}
              </div>
            </section>

            {/* Albums Section */}
            {profile && profile.albums.length > 0 && (
              <section className="space-y-4">
                <h2 className="text-lg font-bold sf-display">Albums</h2>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 gap-4">
                  {profile.albums.map((alb) => (
                    <button
                      key={alb.id}
                      type="button"
                      onClick={() => handleOpenRelease(alb)}
                      className="group text-left focus:outline-none"
                    >
                      <div className="aspect-square rounded-xl overflow-hidden bg-zinc-200 dark:bg-zinc-900 shadow-md">
                        <Artwork
                          urls={[alb.artworkUrl, alb.proxiedArtworkUrl, alb.artworkUrlHD]}
                          alt={alb.title}
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                        />
                      </div>
                      <p className="mt-2 text-xs font-semibold truncate">{alb.title}</p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {alb.year || "Album"}
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Singles & EPs Section */}
            {profile && profile.singles.length > 0 && (
              <section className="space-y-4">
                <h2 className="text-lg font-bold sf-display">Singles &amp; EPs</h2>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-6 gap-4">
                  {profile.singles.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => handleOpenRelease(s)}
                      className="group text-left focus:outline-none"
                    >
                      <div className="aspect-square rounded-xl overflow-hidden bg-zinc-200 dark:bg-zinc-900 shadow-md">
                        <Artwork
                          urls={[s.artworkUrl, s.proxiedArtworkUrl, s.artworkUrlHD]}
                          alt={s.title}
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                        />
                      </div>
                      <p className="mt-2 text-xs font-semibold truncate">{s.title}</p>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {s.year || "Single"}
                      </p>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>

      {/* Artist Info / Bio Modal */}
      {bioOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
          onClick={() => setBioOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-zinc-950 border border-white/15 p-6 text-white shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold sf-display">About {profile?.name ?? artist.name}</h3>
              <button
                type="button"
                onClick={() => setBioOpen(false)}
                className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm text-white/80 leading-relaxed whitespace-pre-line max-h-72 overflow-y-auto">
              {profile?.description || "No artist biography available."}
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
