import type { ArtistItem, Track } from "../types/music";

export const TASTE_PROFILE_KEY = "appmus_taste_profile_v1";

export interface ArtistAffinity {
  name: string;
  artistId?: string | null;
  artworkUrl?: string;
  score: number;
  lastUpdated: number;
}

export interface TasteProfile {
  artists: Record<string, ArtistAffinity>;
  genres: Record<string, number>;
  playCount: number;
}

function emptyProfile(): TasteProfile {
  return { artists: {}, genres: {}, playCount: 0 };
}

function extractPrimaryArtist(artistStr: string): string {
  const parts = artistStr
    .split(/\s*(?:,|&|feat\.?|ft\.?|with|x\s+)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts[0] || artistStr.trim();
}

export function loadTasteProfile(): TasteProfile {
  if (typeof window === "undefined") return emptyProfile();
  try {
    const raw = window.localStorage.getItem(TASTE_PROFILE_KEY);
    if (!raw) return emptyProfile();
    const parsed = JSON.parse(raw) as Partial<TasteProfile>;
    return {
      artists: parsed.artists ?? {},
      genres: parsed.genres ?? {},
      playCount: typeof parsed.playCount === "number" ? parsed.playCount : 0,
    };
  } catch {
    return emptyProfile();
  }
}

export function saveTasteProfile(profile: TasteProfile): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TASTE_PROFILE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors
  }
}

function bumpArtist(
  profile: TasteProfile,
  name: string,
  delta: number,
  artistId?: string | null,
  artworkUrl?: string,
): void {
  const cleanName = extractPrimaryArtist(name);
  if (!cleanName || cleanName === "Local Library" || cleanName === "Unknown Artist") return;
  const key = cleanName.toLowerCase();
  const prev = profile.artists[key];
  profile.artists[key] = {
    name: prev?.name || cleanName,
    artistId: artistId ?? prev?.artistId ?? null,
    artworkUrl: artworkUrl || prev?.artworkUrl,
    score: Math.max(0, (prev?.score ?? 0) + delta),
    lastUpdated: Date.now(),
  };
}

function bumpGenre(profile: TasteProfile, genre: string | null | undefined, delta: number): void {
  if (!genre || genre === "Lossless Audio" || genre === "Local Audio") return;
  const clean = genre.trim();
  if (!clean) return;
  profile.genres[clean] = Math.max(0, (profile.genres[clean] ?? 0) + delta);
}

export function recordTrackPlay(track: Track): TasteProfile {
  const profile = loadTasteProfile();
  bumpArtist(
    profile,
    track.artist,
    2.0,
    track.artistId,
    track.proxiedArtworkUrl || track.artworkUrl,
  );
  bumpGenre(profile, track.genre, 1.0);
  profile.playCount += 1;
  saveTasteProfile(profile);
  return profile;
}

export function recordTrackFavorite(track: Track, isFavorited: boolean): TasteProfile {
  const profile = loadTasteProfile();
  const delta = isFavorited ? 5.0 : -3.0;
  bumpArtist(
    profile,
    track.artist,
    delta,
    track.artistId,
    track.proxiedArtworkUrl || track.artworkUrl,
  );
  bumpGenre(profile, track.genre, isFavorited ? 2.5 : -1.5);
  saveTasteProfile(profile);
  return profile;
}

export function recordArtistVisit(artist: ArtistItem): TasteProfile {
  const profile = loadTasteProfile();
  bumpArtist(
    profile,
    artist.name,
    1.5,
    artist.id,
    artist.proxiedArtworkUrl || artist.artworkUrl,
  );
  bumpGenre(profile, artist.genre, 0.5);
  saveTasteProfile(profile);
  return profile;
}

export function getTopArtists(profile: TasteProfile, limit = 5): ArtistAffinity[] {
  return Object.values(profile.artists)
    .filter((a) => a.score > 0)
    .sort((a, b) => b.score - a.score || b.lastUpdated - a.lastUpdated)
    .slice(0, limit);
}

export function getTopGenres(profile: TasteProfile, limit = 3): string[] {
  return Object.entries(profile.genres)
    .filter(([, score]) => score > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([genre]) => genre);
}

export function clearTasteProfile(): TasteProfile {
  const fresh = emptyProfile();
  saveTasteProfile(fresh);
  return fresh;
}
