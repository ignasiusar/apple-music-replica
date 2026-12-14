export type NavTab = "home" | "browse" | "radio" | "library" | "search" | "settings";

export type LibrarySection = "favorites" | "history" | "queue" | "local";

export type PlaySource = "search" | "artist" | "album" | "radio" | "autoplay" | "queue" | "library";

export interface Track {
  id: string;
  videoId?: string | null;
  title: string;
  artist: string;
  artistId?: string | null;
  album: string;
  albumId?: string | null;
  artworkUrl: string;
  artworkUrlHD?: string;
  artworkUrlHiRes: string;
  artworkTemplate?: string | null;
  proxiedArtworkUrl: string;
  previewUrl?: string | null;
  rawPreviewUrl?: string | null;
  durationMs: number;
  genre?: string | null;
  genreFamily?: string | null;
  reason?: string | null;
  releaseDate?: string | null;
  trackNumber?: number | null;
  explicit?: boolean;
  isLocal?: boolean;
  isAutoplay?: boolean;
  audioBadge?: "Lossless" | "Dolby Atmos" | "High Quality Opus" | "Standard AAC" | "Data Saver · Auto" | "Preview AAC";
}

export type StreamQualityMode = "auto" | "high" | "medium" | "saver";
export type StreamTierName = "high" | "medium" | "saver";

export interface ResolvedStreamTier {
  tier: StreamTierName;
  itag: string;
  codec: string;
  abrKbps: number;
  mimeType: string;
  streamUrl: string;
}

export interface ResolvedStreamResponse {
  found: boolean;
  error?: string;
  videoId?: string;
  matchedTitle?: string;
  channel?: string;
  duration?: number;
  tiers?: Partial<Record<StreamTierName, ResolvedStreamTier>>;
  selectedTier?: ResolvedStreamTier;
}

export type EqPresetName =
  | "Flat"
  | "Acoustic"
  | "Bass Booster"
  | "Classical"
  | "Electronic"
  | "Hip-Hop"
  | "Jazz"
  | "Lounge"
  | "Piano"
  | "R&B"
  | "Rock"
  | "Vocal Booster"
  | "Custom";

export interface DspSettings {
  preset: EqPresetName;
  bands: number[]; // 10 gain values in dB (-12 to +12)
  clarityEnabled: boolean; // +2.4dB harmonic shelf >12kHz
  spatialEnabled: boolean; // Binaural / crossfeed room impulse
  crossfadeSeconds: number; // 0 to 12
  qualityMode: StreamQualityMode;
}

export interface Album {
  id: string;
  title: string;
  artist: string;
  artistId?: string | null;
  artworkUrl: string;
  artworkUrlHD?: string;
  artworkUrlHiRes: string;
  proxiedArtworkUrl: string;
  genre?: string | null;
  releaseDate?: string | null;
  trackCount?: number;
}

export interface CollectionSummary {
  id: string;
  badge: string;
  title: string;
  subtitle: string;
  query: string;
  gradient: string;
  albumId?: string;
  albumSource?: "itunes" | "ytmusic";
  artistId?: string;
  artistName?: string;
  coverUrl?: string;
}

export interface ArtistItem {
  id: string;
  name: string;
  artworkUrl?: string;
  proxiedArtworkUrl?: string;
  genre?: string | null;
  source?: string;
}

export interface ArtistRelease {
  id: string;
  title: string;
  artist: string;
  year?: string | null;
  releaseType: string;
  artworkUrl: string;
  artworkUrlHD?: string;
  proxiedArtworkUrl: string;
  source?: string;
}

export interface ArtistProfile {
  id: string;
  name: string;
  description?: string | null;
  subscribers?: string | null;
  monthlyListeners?: string | null;
  bannerUrl?: string | null;
  proxiedBannerUrl?: string | null;
  avatarUrl?: string | null;
  proxiedAvatarUrl?: string | null;
  latestRelease?: ArtistRelease | null;
  albums: ArtistRelease[];
  singles: ArtistRelease[];
  tracks: Track[];
}

export interface UnifiedSearchResponse {
  topResult:
    | { kind: "artist"; item: ArtistItem }
    | { kind: "song"; item: Track }
    | null;
  artists: ArtistItem[];
  albums: Array<Album & { source?: string }>;
  songs: Track[];
}

export interface RecommendationsResponse {
  seedArtist?: string | null;
  genreFamily?: string | null;
  relatedArtists: ArtistItem[];
  tracks: Track[];
}

export interface RadioResponse {
  tracks: Track[];
  seedVideoId?: string;
  genreFamily?: string | null;
}

export interface PlayRecord {
  id: string;
  trackId: string;
  track: Track;
  startedAt: number;
  listenedMs: number;
  durationMs: number;
  completed: boolean;
  skippedEarly: boolean;
  source: PlaySource;
  device?: string;
}

export interface RecommendationMetrics {
  autoplayCount: number;
  genreContinuityPct: number;
  earlySkipRatePct: number;
  repeatRatePct: number;
  avgAutoplayStreak: number;
}

export interface PairedDevice {
  deviceId: string;
  name: string;
  createdAt: number;
  lastSeenAt: number;
}

export type PaletteColors = [string, string, string, string, string];

export interface LyricWord {
  text: string;
  startTime: number;
  endTime: number;
}

export interface LyricNode {
  id: string;
  type: "line" | "interlude";
  startTime: number;
  endTime: number;
  text: string;
  words: LyricWord[];
}

export interface LyricsResponse {
  found: boolean;
  trackName: string;
  artistName: string;
  albumName?: string | null;
  duration?: number | null;
  instrumental: boolean;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
  source?: string | null;
}

export interface AudioMetrics {
  bassEnergy: number; // 0..1 (20Hz-150Hz)
  vocalEnergy: number; // 0..1 (300Hz-3kHz)
  overallEnergy: number; // 0..1
}
