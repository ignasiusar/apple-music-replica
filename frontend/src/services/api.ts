import type {
  Album,
  ArtistProfile,
  LyricsResponse,
  PairedDevice,
  PlayRecord,
  RadioResponse,
  RecommendationsResponse,
  ResolvedStreamResponse,
  StreamTierName,
  Track,
  UnifiedSearchResponse,
} from "../types/music";

export async function fetchRecommendations(
  artists: string[],
  artistId?: string | null,
  genres: string[] = [],
  signal?: AbortSignal,
  excludeIds: string[] = [],
): Promise<RecommendationsResponse> {
  const params = new URLSearchParams();
  if (artists.length > 0) params.set("artists", artists.join(","));
  if (artistId) params.set("artist_id", artistId);
  if (genres.length > 0) params.set("genres", genres.join(","));
  if (excludeIds.length > 0) params.set("exclude", excludeIds.slice(0, 80).join(","));
  try {
    const res = await fetch(`/api/v1/recommendations?${params.toString()}`, { signal });
    if (!res.ok) return { relatedArtists: [], tracks: [] };
    return (await res.json()) as RecommendationsResponse;
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    return { relatedArtists: [], tracks: [] };
  }
}

export async function fetchTrackRadio(
  videoId: string,
  recentArtists: string[],
  genreFamily?: string | null,
  excludeIds: string[] = [],
  signal?: AbortSignal,
): Promise<RadioResponse> {
  const params = new URLSearchParams({ video_id: videoId, limit: "18" });
  if (recentArtists.length > 0) params.set("recent_artists", recentArtists.slice(0, 8).join(","));
  if (genreFamily) params.set("genre_family", genreFamily);
  if (excludeIds.length > 0) params.set("exclude", excludeIds.slice(0, 60).join(","));
  try {
    const res = await fetch(`/api/v1/radio?${params.toString()}`, { signal });
    if (!res.ok) return { tracks: [] };
    return (await res.json()) as RadioResponse;
  } catch {
    return { tracks: [] };
  }
}

export async function syncHistoryBatch(records: PlayRecord[]): Promise<void> {
  if (records.length === 0) return;
  try {
    const payload = records.map((r) => ({
      id: r.id,
      trackId: r.trackId,
      videoId: r.track.videoId ?? null,
      title: r.track.title,
      artist: r.track.artist,
      album: r.track.album,
      genre: r.track.genreFamily ?? r.track.genre ?? null,
      artworkUrl: r.track.artworkUrl ?? "",
      proxiedArtworkUrl: r.track.proxiedArtworkUrl ?? "",
      durationMs: r.durationMs,
      startedAt: r.startedAt,
      listenedMs: r.listenedMs,
      completed: r.completed,
      skippedEarly: r.skippedEarly,
      source: r.source,
      device: r.device ?? "web",
    }));
    await fetch("/api/v1/history", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    // Offline fallback stays safely in IndexedDB
  }
}

export async function fetchRemoteHistory(limit = 100): Promise<PlayRecord[]> {
  try {
    const res = await fetch(`/api/v1/history?limit=${limit}`);
    if (!res.ok) return [];
    const data = (await res.json()) as { items?: Array<Record<string, unknown>> };
    return (data.items ?? []).map((item) => ({
      id: String(item.id),
      trackId: String(item.trackId),
      startedAt: Number(item.startedAt),
      listenedMs: Number(item.listenedMs ?? 0),
      durationMs: Number(item.durationMs ?? 200000),
      completed: Boolean(item.completed),
      skippedEarly: Boolean(item.skippedEarly),
      source: (item.source as PlayRecord["source"]) ?? "queue",
      device: String(item.device ?? "web"),
      track: {
        id: String(item.trackId),
        videoId: (item.videoId as string | null) ?? null,
        title: String(item.title ?? "Untitled"),
        artist: String(item.artist ?? "Unknown Artist"),
        album: String(item.album ?? "Single"),
        artworkUrl: String(item.artworkUrl ?? ""),
        artworkUrlHiRes: String(item.artworkUrl ?? ""),
        proxiedArtworkUrl: String(item.proxiedArtworkUrl ?? ""),
        durationMs: Number(item.durationMs ?? 200000),
        genre: (item.genre as string | null) ?? null,
      },
    }));
  } catch {
    return [];
  }
}

export async function deleteRemoteHistory(id?: string): Promise<void> {
  try {
    const qs = id ? `?id=${encodeURIComponent(id)}` : "";
    await fetch(`/api/v1/history${qs}`, { method: "DELETE" });
  } catch {
    // Ignore
  }
}

export async function approvePairCode(
  userCode: string,
  deviceName?: string,
): Promise<{ approved: boolean; deviceId: string; name: string }> {
  const res = await fetch("/api/v1/pair/approve", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userCode, deviceName: deviceName || null }),
  });
  if (!res.ok) {
    throw new Error("Kode pairing tidak valid atau sudah kedaluwarsa.");
  }
  return (await res.json()) as { approved: boolean; deviceId: string; name: string };
}

export async function fetchPairedDevices(): Promise<PairedDevice[]> {
  try {
    const res = await fetch("/api/v1/devices");
    if (!res.ok) return [];
    const data = (await res.json()) as { devices?: PairedDevice[] };
    return data.devices ?? [];
  } catch {
    return [];
  }
}

export async function revokePairedDevice(deviceId: string): Promise<boolean> {
  const res = await fetch(`/api/v1/devices/${encodeURIComponent(deviceId)}`, { method: "DELETE" });
  return res.ok;
}

export async function fetchCategoryArtworks(signal?: AbortSignal): Promise<Record<string, string>> {
  try {
    const res = await fetch("/api/category-art", { signal });
    if (!res.ok) return {};
    return (await res.json()) as Record<string, string>;
  } catch {
    return {};
  }
}

export async function searchUnified(
  term: string,
  signal?: AbortSignal,
): Promise<UnifiedSearchResponse> {
  const params = new URLSearchParams({ term });
  const res = await fetch(`/api/search?${params.toString()}`, { signal });
  if (!res.ok) {
    throw new Error(`Unified search failed (${res.status})`);
  }
  return (await res.json()) as UnifiedSearchResponse;
}

export async function lookupYtMusicAlbum(
  browseId: string,
  signal?: AbortSignal,
): Promise<Track[]> {
  const params = new URLSearchParams({ browse_id: browseId });
  const res = await fetch(`/api/ytmusic/album?${params.toString()}`, { signal });
  if (!res.ok) {
    throw new Error(`YTM album lookup failed (${res.status})`);
  }
  const data = (await res.json()) as { tracks: Track[] };
  return data.tracks ?? [];
}

export async function lookupArtistTracks(
  artistId: string,
  artistName: string,
  signal?: AbortSignal,
): Promise<Track[]> {
  const params = new URLSearchParams({
    artist_id: artistId,
    artist_name: artistName,
  });
  const res = await fetch(`/api/artist/tracks?${params.toString()}`, { signal });
  if (!res.ok) {
    throw new Error(`Artist tracks lookup failed (${res.status})`);
  }
  const data = (await res.json()) as { tracks: Track[] };
  return data.tracks ?? [];
}

export async function fetchArtistProfile(
  artistId: string,
  artistName: string,
  avatarUrl?: string,
  signal?: AbortSignal,
): Promise<ArtistProfile> {
  const params = new URLSearchParams({
    artist_id: artistId,
    artist_name: artistName,
  });
  if (avatarUrl) {
    params.set("avatar_url", avatarUrl);
  }
  const res = await fetch(`/api/artist/profile?${params.toString()}`, { signal });
  if (!res.ok) {
    throw new Error(`Artist profile lookup failed (${res.status})`);
  }
  return (await res.json()) as ArtistProfile;
}

export async function resolveFullStream(
  track: Track,
  quality: StreamTierName = "high",
  options?: { signal?: AbortSignal; fresh?: boolean; prefetch?: boolean },
): Promise<ResolvedStreamResponse> {
  const params = new URLSearchParams({
    title: track.title,
    artist: track.artist,
    quality,
  });
  if (track.durationMs > 1000) {
    params.set("duration", String(Math.round(track.durationMs / 1000)));
  }
  if (track.videoId) {
    params.set("video_id", track.videoId);
  }
  if (options?.fresh) {
    params.set("fresh", "1");
  }
  if (options?.prefetch) {
    params.set("prefetch", "1");
  }
  const res = await fetch(`/api/v1/stream/resolve?${params.toString()}`, {
    signal: options?.signal,
  });
  if (!res.ok) {
    return { found: false };
  }
  return (await res.json()) as ResolvedStreamResponse;
}

export async function searchSongs(
  term: string,
  limit = 25,
  signal?: AbortSignal,
): Promise<Track[]> {
  const params = new URLSearchParams({ term, entity: "song", limit: String(limit) });
  const res = await fetch(`/api/itunes/search?${params.toString()}`, { signal });
  if (!res.ok) {
    throw new Error(`Search failed (${res.status})`);
  }
  const data = (await res.json()) as { results: Track[] };
  return data.results.filter((item) => Boolean(item.id && item.title));
}

export async function searchAlbums(
  term: string,
  limit = 16,
  signal?: AbortSignal,
): Promise<Album[]> {
  const params = new URLSearchParams({ term, entity: "album", limit: String(limit) });
  const res = await fetch(`/api/itunes/search?${params.toString()}`, { signal });
  if (!res.ok) {
    throw new Error(`Album search failed (${res.status})`);
  }
  const data = (await res.json()) as { results: Album[] };
  return data.results.filter((item) => Boolean(item.id && item.title));
}

export async function lookupAlbumTracks(
  albumId: string,
  signal?: AbortSignal,
): Promise<Track[]> {
  const params = new URLSearchParams({ id: albumId, entity: "song", limit: "40" });
  const res = await fetch(`/api/itunes/lookup?${params.toString()}`, { signal });
  if (!res.ok) {
    throw new Error(`Album lookup failed (${res.status})`);
  }
  const data = (await res.json()) as { results: Array<Track & { type?: string }> };
  return data.results.filter((item) => item.type === "song");
}

export async function fetchLyrics(
  track: Track,
  videoId?: string | null,
  signal?: AbortSignal,
): Promise<LyricsResponse> {
  const params = new URLSearchParams({
    track_name: track.title,
    artist_name: track.artist,
  });
  if (track.album && track.album !== "Local File") {
    params.set("album_name", track.album);
  }
  if (track.durationMs > 1000) {
    params.set("duration", String(Math.round(track.durationMs / 1000)));
  }
  if (videoId) {
    params.set("video_id", videoId);
  }
  const res = await fetch(`/api/lyrics?${params.toString()}`, { signal });
  if (!res.ok) {
    return {
      found: false,
      trackName: track.title,
      artistName: track.artist,
      instrumental: false,
    };
  }
  return (await res.json()) as LyricsResponse;
}

export const CURATED_MOODS = [
  { id: "holiday", title: "Holiday", query: "Mariah Carey Michael Buble Christmas", gradient: "from-[#d81e3b] to-[#9b1228]" },
  { id: "hits", title: "Hits", query: "Sabrina Carpenter Billie Eilish Bruno Mars", gradient: "from-[#e2b007] to-[#b58404]" },
  { id: "pop", title: "Pop", query: "Dua Lipa Taylor Swift Ariana Grande", gradient: "from-[#f14b80] to-[#c22b5b]" },
  { id: "hiphop", title: "Hip-Hop", query: "Kendrick Lamar Drake Travis Scott", gradient: "from-[#4b8bf5] to-[#2b5ec2]" },
  { id: "country", title: "Country", query: "Morgan Wallen Zach Bryan Luke Combs", gradient: "from-[#df7c1e] to-[#a9550c]" },
  { id: "dance", title: "Dance", query: "Fred again Disclosure Calvin Harris", gradient: "from-[#06c170] to-[#04884d]" },
  { id: "rock", title: "Rock", query: "Arctic Monkeys Queen Foo Fighters", gradient: "from-[#ef552b] to-[#b53214]" },
  { id: "rnb", title: "R&B", query: "The Weeknd Frank Ocean SZA", gradient: "from-[#8f6ef5] to-[#6342c7]" },
  { id: "indie", title: "Indie", query: "Tame Impala Pamungkas Bernadya", gradient: "from-[#2d7d9a] to-[#174b63]" },
  { id: "chill", title: "Chill", query: "Khruangbin Cigarettes After Sex", gradient: "from-[#149a90] to-[#0a635d]" },
  { id: "kpop", title: "K-Pop", query: "NewJeans BTS BLACKPINK aespa", gradient: "from-[#f71f54] to-[#a90d34]" },
  { id: "jazz", title: "Jazz", query: "Kamasi Washington Miles Davis Laufey", gradient: "from-[#b46927] to-[#733c10]" },
  { id: "classical", title: "Classical", query: "Max Richter Ludovico Einaudi", gradient: "from-[#6e7b8b] to-[#3a424d]" },
  { id: "electronic", title: "Electronic", query: "Daft Punk Kaytranada Rufus Du Sol", gradient: "from-[#5058e5] to-[#2d329e]" },
  { id: "indonesian", title: "Indonesian Pop", query: "Bernadya Tulus Pamungkas Hindia", gradient: "from-[#e0355a] to-[#8a1834]" },
];

export const RADIO_STATIONS = [
  {
    id: "am1",
    name: "Appmus 1",
    subtitle: "The New Music Daily Show",
    tagline: "LIVE · Global Pop & Culture",
    query: "Sabrina Carpenter Charli xcx",
    accent: "from-[#FA2D48] via-rose-600 to-orange-500",
  },
  {
    id: "amhits",
    name: "Appmus Hits",
    subtitle: "80s, 90s & 2000s Anthems",
    tagline: "LIVE · Timeless Favorites",
    query: "Michael Jackson Fleetwood Mac",
    accent: "from-indigo-600 via-blue-600 to-sky-500",
  },
  {
    id: "amchill",
    name: "Appmus Chill",
    subtitle: "Ambient, Lo-Fi & Downtempo",
    tagline: "LIVE · Unwind & Breathe",
    query: "Bonobo Tycho",
    accent: "from-emerald-600 via-teal-600 to-cyan-500",
  },
  {
    id: "amclub",
    name: "Appmus Club",
    subtitle: "Continuous DJ Mixes",
    tagline: "LIVE · 128 BPM Energy",
    query: "Kaytranada Disclosure",
    accent: "from-fuchsia-600 via-purple-600 to-violet-600",
  },
];
