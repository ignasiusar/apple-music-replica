import type { ArtistItem, Track } from "../types/music";

export const TASTE_PROFILE_KEY = "appmus_taste_profile_v1";
const HALF_LIFE_MS = 30 * 86400 * 1000; // Decay factor 0.5 every ~30 days (Fase B 4.7)

const GENRE_FAMILY_MAP: Record<string, string> = {
  pop: "Pop",
  "dance pop": "Pop",
  synthpop: "Pop",
  "indo pop": "Pop",
  "pop indonesia": "Pop",
  "indonesian pop": "Pop",
  "k-pop": "Pop",
  "j-pop": "Pop",
  "hip-hop/rap": "Hip-Hop",
  "hip-hop": "Hip-Hop",
  rap: "Hip-Hop",
  trap: "Hip-Hop",
  "r&b/soul": "R&B",
  "r&b": "R&B",
  soul: "R&B",
  "neo-soul": "R&B",
  alternative: "Indie",
  indie: "Indie",
  "indie pop": "Indie",
  "indie rock": "Indie",
  rock: "Rock",
  "hard rock": "Rock",
  "alt-rock": "Rock",
  punk: "Rock",
  metal: "Metal",
  "heavy metal": "Metal",
  electronic: "Electronic",
  dance: "Electronic",
  house: "Electronic",
  techno: "Electronic",
  edm: "Electronic",
  jazz: "Jazz",
  blues: "Jazz",
  classical: "Classical",
  soundtrack: "Classical",
  country: "Country",
  folk: "Country",
  "singer/songwriter": "Indie",
  latin: "Latin",
  reggae: "Reggae",
  dangdut: "Dangdut",
};

const ADJACENT_FAMILIES: Record<string, string[]> = {
  Pop: ["Pop", "Indie", "R&B", "Electronic"],
  Indie: ["Indie", "Pop", "Rock", "R&B"],
  Rock: ["Rock", "Indie", "Metal"],
  Metal: ["Metal", "Rock"],
  "Hip-Hop": ["Hip-Hop", "R&B", "Electronic"],
  "R&B": ["R&B", "Pop", "Hip-Hop", "Jazz", "Indie"],
  Electronic: ["Electronic", "Pop", "Hip-Hop"],
  Jazz: ["Jazz", "R&B", "Classical"],
  Classical: ["Classical", "Jazz"],
  Country: ["Country", "Indie", "Rock"],
  Latin: ["Latin", "Pop", "R&B"],
  Reggae: ["Reggae", "R&B", "Hip-Hop"],
  Dangdut: ["Dangdut", "Pop"],
};

export function normalizeGenreFamily(genre: string | null | undefined): string | null {
  if (!genre || genre === "Lossless Audio" || genre === "Local Audio") return null;
  const clean = genre.trim().toLowerCase();
  if (!clean) return null;
  if (GENRE_FAMILY_MAP[clean]) return GENRE_FAMILY_MAP[clean];
  for (const [k, fam] of Object.entries(GENRE_FAMILY_MAP)) {
    if (clean.includes(k)) return fam;
  }
  return genre.trim();
}

export function areFamiliesAdjacent(a: string | null, b: string | null): boolean {
  if (!a || !b) return true;
  if (a === b) return true;
  return (ADJACENT_FAMILIES[a] ?? [a]).includes(b);
}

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
  lastDecayedAt?: number;
  playCount: number;
}

function emptyProfile(): TasteProfile {
  return { artists: {}, genres: {}, lastDecayedAt: Date.now(), playCount: 0 };
}

export function extractPrimaryArtist(artistStr: string): string {
  const parts = artistStr
    .split(/\s*(?:,|&|feat\.?|ft\.?|with|x\s+)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts[0] || artistStr.trim();
}

function applyDecay(profile: TasteProfile, now = Date.now()): TasteProfile {
  const last = profile.lastDecayedAt ?? now;
  const elapsed = Math.max(0, now - last);
  if (elapsed < 3600_000) return profile;
  const factor = Math.pow(0.5, elapsed / HALF_LIFE_MS);
  Object.values(profile.artists).forEach((entry) => {
    entry.score = Math.max(0, entry.score * factor);
  });
  Object.keys(profile.genres).forEach((k) => {
    profile.genres[k] = Math.max(0, profile.genres[k] * factor);
  });
  profile.lastDecayedAt = now;
  return profile;
}

export function loadTasteProfile(): TasteProfile {
  if (typeof window === "undefined") return emptyProfile();
  try {
    const raw = window.localStorage.getItem(TASTE_PROFILE_KEY);
    if (!raw) return emptyProfile();
    const parsed = JSON.parse(raw) as Partial<TasteProfile>;
    return applyDecay({
      artists: parsed.artists ?? {},
      genres: parsed.genres ?? {},
      lastDecayedAt: parsed.lastDecayedAt ?? Date.now(),
      playCount: typeof parsed.playCount === "number" ? parsed.playCount : 0,
    });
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
  const fam = normalizeGenreFamily(genre);
  if (!fam) return;
  profile.genres[fam] = Math.max(0, (profile.genres[fam] ?? 0) + delta);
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
  bumpGenre(profile, track.genreFamily || track.genre, 1.0);
  profile.playCount += 1;
  saveTasteProfile(profile);
  return profile;
}

/**
 * Fase B 4.7 completion & skip learning signals:
 * - >= 80% listened: +2.0 artist, +1.0 genre
 * - 30-80% or >= 30s listened: +1.0 artist, +0.5 genre
 * - < 10s early skip: -1.5 artist, -0.5 genre
 */
export function recordTrackOutcome(
  track: Track,
  listenedMs: number,
  durationMs: number,
): TasteProfile {
  const profile = loadTasteProfile();
  const safeDur = Math.max(10_000, durationMs || track.durationMs || 180_000);
  const ratio = listenedMs / safeDur;

  if (listenedMs < 10_000) {
    bumpArtist(profile, track.artist, -1.5, track.artistId);
    bumpGenre(profile, track.genreFamily || track.genre, -0.5);
  } else if (ratio >= 0.8) {
    bumpArtist(profile, track.artist, 2.0, track.artistId, track.proxiedArtworkUrl || track.artworkUrl);
    bumpGenre(profile, track.genreFamily || track.genre, 1.0);
  } else if (ratio >= 0.3 || listenedMs >= 30_000) {
    bumpArtist(profile, track.artist, 1.0, track.artistId, track.proxiedArtworkUrl || track.artworkUrl);
    bumpGenre(profile, track.genreFamily || track.genre, 0.5);
  }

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
  bumpGenre(profile, track.genreFamily || track.genre, isFavorited ? 2.5 : -1.5);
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
