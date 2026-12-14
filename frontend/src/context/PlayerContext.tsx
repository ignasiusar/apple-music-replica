import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { audioEngine } from "../engine/audioEngine";
import { DEFAULT_PALETTE, extractPaletteFromImage } from "../engine/colorExtractor";
import { EQ_PRESETS, resolveTargetQualityTier } from "../engine/dspPresets";
import {
  clearAllPlayHistory,
  computeRecommendationMetrics,
  deletePlayRecordIds,
  getUniqueRecentTracksFromHistory,
  loadPlayHistory,
  putPlayRecords,
} from "../engine/historyStore";
import { parseLrc } from "../engine/lrcParser";
import { loadPlayerSession, savePlayerSession } from "../engine/sessionState";
import {
  areFamiliesAdjacent,
  clearTasteProfile,
  extractPrimaryArtist,
  loadTasteProfile,
  normalizeGenreFamily,
  recordArtistVisit,
  recordTrackFavorite,
  recordTrackOutcome,
  recordTrackPlay,
  type TasteProfile,
} from "../engine/tasteEngine";
import {
  deleteRemoteHistory,
  fetchLyrics,
  fetchRemoteHistory,
  fetchTrackRadio,
  resolveFullStream,
  syncHistoryBatch,
} from "../services/api";
import {
  detectTvMode,
  getSavedUiMode,
  isAppleTouchDevice,
  saveUiMode,
  supportsOpusPlayback,
  type UiModePreference,
} from "../utils/device";
import type {
  ArtistItem,
  CollectionSummary,
  DspSettings,
  LibrarySection,
  LyricNode,
  LyricsResponse,
  NavTab,
  PaletteColors,
  PlayRecord,
  PlaySource,
  RecommendationMetrics,
  ResolvedStreamResponse,
  ResolvedStreamTier,
  StreamTierName,
  Track,
} from "../types/music";

interface PlaybackTimeValue {
  currentTime: number;
  duration: number;
}

interface PlayerContextValue {
  theme: "dark" | "light";
  toggleTheme: () => void;
  uiMode: UiModePreference;
  setUiMode: (mode: UiModePreference) => void;
  isTvMode: boolean;
  lavaLampEnabled: boolean;
  setLavaLampEnabled: (enabled: boolean) => void;
  autoplayEnabled: boolean;
  setAutoplayEnabled: (enabled: boolean) => void;
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
  librarySection: LibrarySection;
  setLibrarySection: (section: LibrarySection) => void;
  openHistoryPage: () => void;
  selectedCollection: CollectionSummary | null;
  openCollection: (collection: CollectionSummary) => void;
  closeCollection: () => void;
  selectedArtist: ArtistItem | null;
  openArtist: (artist: ArtistItem) => void;
  closeArtist: () => void;
  shuffleEnabled: boolean;
  toggleShuffle: () => void;
  repeatMode: "off" | "all" | "one";
  cycleRepeatMode: () => void;
  currentTrack: Track | null;
  queue: Track[];
  recentlyPlayed: Track[];
  historyRecords: PlayRecord[];
  deleteHistoryEntry: (id: string) => Promise<void>;
  clearAllHistory: () => Promise<void>;
  recommendationMetrics: RecommendationMetrics;
  favorites: Track[];
  localTracks: Track[];
  isPlaying: boolean;
  resolvingAudio: boolean;
  isBuffering: boolean;
  duration: number;
  volume: number;
  isNowPlayingOpen: boolean;
  setNowPlayingOpen: (open: boolean) => void;
  isLyricsOpen: boolean;
  setLyricsOpen: (open: boolean) => void;
  isQueueOpen: boolean;
  setQueueOpen: (open: boolean) => void;
  palette: PaletteColors;
  lyricsNodes: LyricNode[];
  lyricsMeta: LyricsResponse | null;
  lyricsLoading: boolean;
  audioError: string | null;
  dspSettings: DspSettings;
  updateDspSettings: (patch: Partial<DspSettings>) => void;
  activeStreamInfo: ResolvedStreamTier | null;
  autoDowngraded: boolean;
  playTrack: (
    track: Track,
    newQueue?: Track[],
    isCrossfadeTransition?: boolean,
    startAt?: number,
    source?: PlaySource,
  ) => Promise<void>;
  togglePlay: () => Promise<void>;
  nextTrack: () => Promise<void>;
  prevTrack: () => Promise<void>;
  seek: (seconds: number) => void;
  setVolume: (vol: number) => void;
  toggleFavorite: (track: Track) => void;
  isFavorite: (trackId: string) => boolean;
  addLocalFiles: (files: FileList | File[]) => void;
  tasteProfile: TasteProfile;
  resetTasteProfile: () => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);
const PlaybackTimeContext = createContext<PlaybackTimeValue>({ currentTime: 0, duration: 0 });

export const PlayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const initialSession = useMemo(() => loadPlayerSession(), []);

  const [theme, setTheme] = useState<"dark" | "light">("dark");
  const [uiMode, setUiModeState] = useState<UiModePreference>(() => getSavedUiMode());
  const [isTvMode, setIsTvMode] = useState<boolean>(() => detectTvMode(getSavedUiMode()));
  const [lavaLampEnabled, setLavaLampEnabled] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    return !detectTvMode() && !reducedMotion;
  });
  const [autoplayEnabled, setAutoplayEnabled] = useState<boolean>(true);
  const [activeTab, setActiveTabState] = useState<NavTab>("home");
  const [librarySection, setLibrarySection] = useState<LibrarySection>("favorites");
  const [selectedCollection, setSelectedCollection] = useState<CollectionSummary | null>(null);
  const [selectedArtist, setSelectedArtist] = useState<ArtistItem | null>(null);
  const [shuffleEnabled, setShuffleEnabled] = useState(false);
  const [repeatMode, setRepeatMode] = useState<"off" | "all" | "one">("off");
  const [currentTrack, setCurrentTrack] = useState<Track | null>(
    () => initialSession?.currentTrack ?? null,
  );
  const [queue, setQueue] = useState<Track[]>(() => initialSession?.queue ?? []);
  const [recentlyPlayed, setRecentlyPlayed] = useState<Track[]>(
    () => initialSession?.recentlyPlayed ?? [],
  );
  const [historyRecords, setHistoryRecords] = useState<PlayRecord[]>([]);
  const [favorites, setFavorites] = useState<Track[]>([]);
  const [localTracks, setLocalTracks] = useState<Track[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [resolvingAudio, setResolvingAudio] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [currentTime, setCurrentTime] = useState(() => initialSession?.currentTime ?? 0);
  const [duration, setDuration] = useState(() => initialSession?.duration ?? 0);
  const [volume, setVolumeState] = useState(0.85);
  const [isNowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [isLyricsOpen, setLyricsOpen] = useState(false);
  const [isQueueOpen, setQueueOpen] = useState(false);
  const [palette, setPalette] = useState<PaletteColors>(DEFAULT_PALETTE);
  const [lyricsNodes, setLyricsNodes] = useState<LyricNode[]>([]);
  const [lyricsMeta, setLyricsMeta] = useState<LyricsResponse | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const [dspSettings, setDspSettings] = useState<DspSettings>({
    preset: "Flat",
    bands: [...EQ_PRESETS.Flat],
    clarityEnabled: true,
    spatialEnabled: false,
    crossfadeSeconds: 0,
    qualityMode: "auto",
  });
  const [activeStreamInfo, setActiveStreamInfo] = useState<ResolvedStreamTier | null>(null);
  const [autoDowngraded, setAutoDowngraded] = useState(false);
  const [tasteProfile, setTasteProfile] = useState<TasteProfile>(() => loadTasteProfile());

  const queueRef = useRef<Track[]>([]);
  const currentTrackRef = useRef<Track | null>(null);
  const currentTimeRef = useRef<number>(currentTime);
  const durationRef = useRef<number>(0);
  const recentlyPlayedRef = useRef<Track[]>(recentlyPlayed);
  const historyRecordsRef = useRef<PlayRecord[]>(historyRecords);
  const resumeStartAtRef = useRef<number>(initialSession?.currentTime ?? 0);
  const shuffleRef = useRef<boolean>(shuffleEnabled);
  const repeatRef = useRef<"off" | "all" | "one">(repeatMode);
  const autoplayRef = useRef<boolean>(autoplayEnabled);
  const dspRef = useRef<DspSettings>(dspSettings);
  const playSessionRef = useRef<number>(0);
  const resolvedMapRef = useRef<Map<string, { res: ResolvedStreamResponse; resolvedAt: number }>>(
    new Map(),
  );
  const lyricsFetchedTrackRef = useRef<{ id: string; withVideoId: boolean } | null>(null);
  const activeTierRef = useRef<StreamTierName>("high");
  const prefetchedTrackIdRef = useRef<string | null>(null);
  const crossfadedTrackIdRef = useRef<string | null>(null);
  const resolveAbortRef = useRef<AbortController | null>(null);
  const prefetchAbortRef = useRef<AbortController | null>(null);
  const prefetchTimerRef = useRef<number | null>(null);
  const autoplayFetchingRef = useRef<boolean>(false);
  const plannedNextTrackIdRef = useRef<string | null>(null);
  const activePlaySessionMetaRef = useRef<{
    track: Track;
    startedAt: number;
    source: PlaySource;
    accumulatedMs: number;
    lastTickAt: number | null;
  } | null>(null);
  const consecutiveSkipRef = useRef<{ artist: string; family: string | null; count: number }>({
    artist: "",
    family: null,
    count: 0,
  });
  const suppressedArtistsRef = useRef<Set<string>>(new Set());
  const suppressedFamiliesRef = useRef<Set<string>>(new Set());

  queueRef.current = queue;
  currentTrackRef.current = currentTrack;
  currentTimeRef.current = currentTime;
  durationRef.current = duration;
  recentlyPlayedRef.current = recentlyPlayed;
  historyRecordsRef.current = historyRecords;
  shuffleRef.current = shuffleEnabled;
  repeatRef.current = repeatMode;
  autoplayRef.current = autoplayEnabled;
  dspRef.current = dspSettings;

  const setUiMode = useCallback((mode: UiModePreference) => {
    saveUiMode(mode);
    setUiModeState(mode);
    const nextTv = detectTvMode(mode);
    setIsTvMode(nextTv);
    if (nextTv) {
      setLavaLampEnabled(false);
    } else {
      const reducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
      if (!reducedMotion) setLavaLampEnabled(true);
    }
  }, []);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.classList.toggle("tv", isTvMode);
    document.body.classList.toggle("tv", isTvMode);
  }, [isTvMode]);

  useEffect(() => {
    const unsubBuff = audioEngine.onBuffering((buff) => setIsBuffering(buff));
    return () => unsubBuff();
  }, []);

  // Load IndexedDB playback history + background sync remote devices (Fase A-3)
  useEffect(() => {
    let active = true;
    void (async () => {
      const local = await loadPlayHistory(500);
      if (!active) return;
      if (local.length > 0) {
        setHistoryRecords(local);
        const unique = getUniqueRecentTracksFromHistory(local, 16);
        if (unique.length > 0) setRecentlyPlayed(unique);
      }
      const remote = await fetchRemoteHistory(120);
      if (!active || remote.length === 0) return;
      const mergedMap = new Map<string, PlayRecord>();
      [...local, ...remote].forEach((r) => mergedMap.set(r.id, r));
      const merged = Array.from(mergedMap.values()).sort((a, b) => b.startedAt - a.startedAt);
      await putPlayRecords(remote);
      if (!active) return;
      setHistoryRecords(merged);
      const unique = getUniqueRecentTracksFromHistory(merged, 16);
      if (unique.length > 0) setRecentlyPlayed(unique);
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark" || isTvMode) {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
  }, [theme, isTvMode]);

  useEffect(() => {
    audioEngine.applyDspSettings(dspSettings);
  }, [dspSettings]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  }, []);

  const setActiveTab = useCallback((tab: NavTab) => {
    setActiveTabState(tab);
    setSelectedCollection(null);
    setSelectedArtist(null);
  }, []);

  const openHistoryPage = useCallback(() => {
    setSelectedCollection(null);
    setSelectedArtist(null);
    setLibrarySection("history");
    setActiveTabState("library");
  }, []);

  const openCollection = useCallback((collection: CollectionSummary) => {
    setSelectedCollection(collection);
  }, []);

  const closeCollection = useCallback(() => {
    setSelectedCollection(null);
  }, []);

  const openArtist = useCallback((artist: ArtistItem) => {
    setSelectedCollection(null);
    setSelectedArtist(artist);
    setTasteProfile(recordArtistVisit(artist));
  }, []);

  const closeArtist = useCallback(() => {
    setSelectedArtist(null);
  }, []);

  const toggleShuffle = useCallback(() => {
    setShuffleEnabled((prev) => !prev);
  }, []);

  const cycleRepeatMode = useCallback(() => {
    setRepeatMode((prev) => (prev === "off" ? "all" : prev === "all" ? "one" : "off"));
  }, []);

  // Persist latest played track & exact length in sessionStorage (cleared automatically when tab/browser closes)
  useEffect(() => {
    savePlayerSession({
      currentTrack,
      queue,
      recentlyPlayed,
      currentTime: currentTimeRef.current,
      duration,
    });
  }, [currentTrack, queue, recentlyPlayed, duration]);

  useEffect(() => {
    const flushSession = () => {
      savePlayerSession({
        currentTrack: currentTrackRef.current,
        queue: queueRef.current,
        recentlyPlayed: recentlyPlayedRef.current,
        currentTime: currentTimeRef.current,
        duration: durationRef.current,
      });
    };
    const interval = window.setInterval(flushSession, 1500);
    window.addEventListener("pagehide", flushSession);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("pagehide", flushSession);
    };
  }, []);

  // Extract 5 dominant album colors whenever active track changes
  useEffect(() => {
    let cancelled = false;
    const artSource = currentTrack?.proxiedArtworkUrl || currentTrack?.artworkUrl;
    if (!artSource) {
      setPalette(DEFAULT_PALETTE);
      return;
    }
    extractPaletteFromImage(artSource).then((extracted) => {
      if (!cancelled) {
        setPalette(extracted);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentTrack?.id, currentTrack?.proxiedArtworkUrl, currentTrack?.artworkUrl]);

  // Fetch synced lyrics whenever active track changes (skip duplicate request when videoId already known)
  useEffect(() => {
    if (!currentTrack) {
      setLyricsNodes([]);
      setLyricsMeta(null);
      lyricsFetchedTrackRef.current = null;
      return;
    }
    const controller = new AbortController();
    const knownVideoId =
      currentTrack.videoId ?? resolvedMapRef.current.get(currentTrack.id)?.res.videoId ?? null;
    lyricsFetchedTrackRef.current = { id: currentTrack.id, withVideoId: Boolean(knownVideoId) };
    setLyricsLoading(true);
    fetchLyrics(currentTrack, knownVideoId, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setLyricsMeta(res);
        const trackSecs = Math.max(durationRef.current || currentTrack.durationMs / 1000, 30);
        if (res.syncedLyrics) {
          setLyricsNodes(parseLrc(res.syncedLyrics, trackSecs));
        } else {
          setLyricsNodes([]);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setLyricsMeta(null);
          setLyricsNodes([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLyricsLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [currentTrack?.id]);

  const STREAM_CLIENT_CACHE_MS = 90 * 60 * 1000;

  const getOrResolveStream = useCallback(
    async (
      track: Track,
      targetTier: StreamTierName,
      forceRefresh = false,
      signal?: AbortSignal,
      prefetch = false,
    ): Promise<ResolvedStreamResponse | null> => {
      if (track.isLocal) return null;
      if (!forceRefresh) {
        const existing = resolvedMapRef.current.get(track.id);
        if (
          existing &&
          existing.res.found &&
          existing.res.tiers &&
          Date.now() - existing.resolvedAt < STREAM_CLIENT_CACHE_MS
        ) {
          return existing.res;
        }
      }
      const res = await resolveFullStream(track, targetTier, {
        signal,
        fresh: forceRefresh,
        prefetch,
      });
      if (res.found) {
        resolvedMapRef.current.set(track.id, { res, resolvedAt: Date.now() });
      }
      return res;
    },
    [],
  );

  const pickTierFromResolved = (
    resolved: ResolvedStreamResponse | null,
    desiredTier: StreamTierName,
  ): ResolvedStreamTier | null => {
    if (!resolved?.found || !resolved.tiers) return null;
    // P1-2: Respect device Opus support when resolved returns multiple tiers
    const effective = !supportsOpusPlayback() && desiredTier !== "saver" ? "medium" : desiredTier;
    return (
      resolved.tiers[effective] ??
      resolved.tiers[desiredTier] ??
      resolved.selectedTier ??
      resolved.tiers.medium ??
      resolved.tiers.high ??
      resolved.tiers.saver ??
      null
    );
  };

  const pickSmartNextTrack = useCallback(
    (activeTrack: Track, list: Track[]): Track | null => {
      if (list.length <= 1) return null;
      const idx = list.findIndex((t) => t.id === activeTrack.id);
      if (!shuffleRef.current) {
        return idx >= 0 ? list[(idx + 1) % list.length] : list[0];
      }
      if (plannedNextTrackIdRef.current) {
        const planned = list.find((t) => t.id === plannedNextTrackIdRef.current);
        if (planned && planned.id !== activeTrack.id) return planned;
      }
      // Smart shuffle (Fase B 4.6): prefer candidates matching/adjacent genre family and non-suppressed
      const curFam = activeTrack.genreFamily || normalizeGenreFamily(activeTrack.genre);
      const others = list.filter((t) => t.id !== activeTrack.id);
      const compatible = others.filter((t) => {
        const artKey = extractPrimaryArtist(t.artist).toLowerCase();
        const fam = t.genreFamily || normalizeGenreFamily(t.genre);
        if (suppressedArtistsRef.current.has(artKey)) return false;
        if (fam && suppressedFamiliesRef.current.has(fam)) return false;
        return areFamiliesAdjacent(curFam, fam);
      });
      const pool = compatible.length > 0 ? compatible : others;
      const chosen = pool[Math.floor(Math.random() * pool.length)] ?? null;
      plannedNextTrackIdRef.current = chosen?.id ?? null;
      return chosen;
    },
    [],
  );

  // P0-2: Only prefetch the single upcoming track, delayed 10s so rapid skipping spends zero CPU
  const preloadNextTrack = useCallback(
    (activeTrack: Track, list: Track[], desiredTier: StreamTierName, signal?: AbortSignal) => {
      const nextItem = pickSmartNextTrack(activeTrack, list);
      if (!nextItem || nextItem.isLocal || nextItem.id === activeTrack.id) return;
      plannedNextTrackIdRef.current = nextItem.id;

      // Byte preload on iOS Safari is blocked/wasted before interaction (diagnosa #4)
      const allowBytePreload = dspRef.current.qualityMode !== "saver" && !isAppleTouchDevice();
      void getOrResolveStream(nextItem, desiredTier, false, signal, true)
        .then((res) => {
          if (signal?.aborted) return;
          const tierObj = pickTierFromResolved(res, desiredTier);
          if (allowBytePreload && tierObj?.streamUrl) {
            prefetchedTrackIdRef.current = nextItem.id;
            audioEngine.preload(tierObj.streamUrl);
          }
        })
        .catch(() => {
          // Ignore aborted prefetch
        });
    },
    [getOrResolveStream, pickSmartNextTrack],
  );

  const schedulePrefetch = useCallback(
    (track: Track, list: Track[], desiredTier: StreamTierName, sid: number) => {
      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current);
        prefetchTimerRef.current = null;
      }
      prefetchAbortRef.current?.abort();

      prefetchTimerRef.current = window.setTimeout(() => {
        prefetchTimerRef.current = null;
        if (playSessionRef.current !== sid) return;
        const ctrl = new AbortController();
        prefetchAbortRef.current = ctrl;
        preloadNextTrack(track, list, desiredTier, ctrl.signal);
      }, 10_000);
    },
    [preloadNextTrack],
  );

  const finalizeActivePlayRecord = useCallback((isSkipTransition: boolean) => {
    const meta = activePlaySessionMetaRef.current;
    if (!meta) return;
    activePlaySessionMetaRef.current = null;

    const now = Date.now();
    let totalMs = meta.accumulatedMs;
    if (meta.lastTickAt !== null) {
      totalMs += Math.max(0, now - meta.lastTickAt);
    }
    const durMs = Math.max(10_000, durationRef.current * 1000 || meta.track.durationMs || 180_000);
    const skippedEarly = isSkipTransition && totalMs < 10_000;
    const completed = totalMs / durMs >= 0.8;
    const countedAsPlay = totalMs >= 30_000 || totalMs / durMs >= 0.5;

    if (!countedAsPlay && !skippedEarly) return;

    setTasteProfile(recordTrackOutcome(meta.track, totalMs, durMs));

    // Fase B 4.7: consecutive skips (<10s) of same artist/genre suppress them & clean queued autoplay items
    const artKey = extractPrimaryArtist(meta.track.artist).toLowerCase();
    const fam = meta.track.genreFamily || normalizeGenreFamily(meta.track.genre);
    if (skippedEarly) {
      const prevSkip = consecutiveSkipRef.current;
      const sameSignal = prevSkip.artist === artKey || (fam && prevSkip.family === fam);
      const nextCount = sameSignal ? prevSkip.count + 1 : 1;
      consecutiveSkipRef.current = { artist: artKey, family: fam, count: nextCount };
      if (nextCount >= 2) {
        if (artKey) suppressedArtistsRef.current.add(artKey);
        if (fam) suppressedFamiliesRef.current.add(fam);
        setQueue((prev) =>
          prev.filter((t) => {
            if (!t.isAutoplay) return true;
            const tArt = extractPrimaryArtist(t.artist).toLowerCase();
            const tFam = t.genreFamily || normalizeGenreFamily(t.genre);
            return tArt !== artKey && (!fam || tFam !== fam);
          }),
        );
      }
    } else if (countedAsPlay) {
      consecutiveSkipRef.current = { artist: "", family: null, count: 0 };
    }

    const record: PlayRecord = {
      id: `play-${meta.startedAt}-${Math.random().toString(36).slice(2, 8)}`,
      trackId: meta.track.id,
      track: meta.track,
      startedAt: meta.startedAt,
      listenedMs: Math.round(totalMs),
      durationMs: Math.round(durMs),
      completed,
      skippedEarly,
      source: meta.source,
      device: isTvMode ? "web-tv" : isAppleTouchDevice() ? "iphone" : "web",
    };

    setHistoryRecords((prev) => {
      const next = [record, ...prev].slice(0, 5000);
      const unique = getUniqueRecentTracksFromHistory(next, 16);
      if (unique.length > 0) setRecentlyPlayed(unique);
      return next;
    });
    void putPlayRecords([record]).then(() => syncHistoryBatch([record]));
  }, [isTvMode]);

  const topUpAutoplay = useCallback(async (seedTrack: Track, force = false): Promise<Track[]> => {
    if (!autoplayRef.current || autoplayFetchingRef.current) return [];
    const videoId =
      seedTrack.videoId ?? resolvedMapRef.current.get(seedTrack.id)?.res.videoId ?? null;
    if (!videoId) return [];

    const q = queueRef.current;
    const idx = q.findIndex((t) => t.id === seedTrack.id);
    if (!force && idx >= 0 && q.length - idx - 1 > 3) return [];

    autoplayFetchingRef.current = true;
    try {
      const recentRecords = historyRecordsRef.current.slice(0, 8);
      const recentArtists = Array.from(
        new Set(
          [seedTrack.artist, ...recentRecords.map((r) => r.track.artist)].filter(Boolean),
        ),
      ).slice(0, 8);
      const domFamily =
        seedTrack.genreFamily ||
        normalizeGenreFamily(seedTrack.genre) ||
        recentRecords
          .map((r) => r.track.genreFamily || normalizeGenreFamily(r.track.genre))
          .find(Boolean) ||
        null;
      const excludeIds = Array.from(
        new Set([
          ...q.map((t) => t.id),
          ...historyRecordsRef.current.slice(0, 50).map((r) => r.trackId),
        ]),
      );

      const res = await fetchTrackRadio(videoId, recentArtists, domFamily, excludeIds);
      const fresh = (res.tracks ?? [])
        .filter((t) => {
          const artK = extractPrimaryArtist(t.artist).toLowerCase();
          const f = t.genreFamily || normalizeGenreFamily(t.genre);
          return (
            !suppressedArtistsRef.current.has(artK) &&
            (!f || !suppressedFamiliesRef.current.has(f)) &&
            !queueRef.current.some((p) => p.id === t.id)
          );
        })
        .map((t) => ({ ...t, isAutoplay: true }));

      if (fresh.length > 0) {
        setQueue((prev) => [
          ...prev,
          ...fresh.filter((t) => !prev.some((p) => p.id === t.id)),
        ]);
      }
      return fresh;
    } finally {
      autoplayFetchingRef.current = false;
    }
  }, []);

  const playTrack = useCallback(
    async (
      track: Track,
      newQueue?: Track[],
      isCrossfadeTransition = false,
      startAt = 0,
      source: PlaySource = "queue",
    ) => {
      // P1-3: Synchronously unlock both audio decks during user gesture before awaits
      audioEngine.unlockDecks();
      // Finalize previous active play record cleanly before overwriting session
      finalizeActivePlayRecord(!isCrossfadeTransition);

      const sessionId = ++playSessionRef.current;
      resolveAbortRef.current?.abort();
      prefetchAbortRef.current?.abort();
      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current);
        prefetchTimerRef.current = null;
      }

      const resolveController = new AbortController();
      resolveAbortRef.current = resolveController;

      resumeStartAtRef.current = 0;
      plannedNextTrackIdRef.current = null;
      setAudioError(null);
      setAutoDowngraded(false);
      setCurrentTrack(track);
      setCurrentTime(startAt);
      setDuration((prev) =>
        currentTrackRef.current?.id === track.id && prev > 0
          ? prev
          : track.durationMs
            ? track.durationMs / 1000
            : 30,
      );
      prefetchedTrackIdRef.current = null;
      crossfadedTrackIdRef.current = null;

      activePlaySessionMetaRef.current = {
        track,
        startedAt: Date.now(),
        source: track.isAutoplay ? "autoplay" : source,
        accumulatedMs: 0,
        lastTickAt: null,
      };

      if (newQueue && newQueue.length > 0) {
        setQueue(newQueue);
      } else {
        setQueue((prev) => {
          if (prev.some((t) => t.id === track.id)) return prev;
          return [track, ...prev];
        });
      }

      setRecentlyPlayed((prev) => {
        const filtered = prev.filter((t) => t.id !== track.id);
        return [track, ...filtered].slice(0, 16);
      });
      if (!isCrossfadeTransition) {
        setTasteProfile(recordTrackPlay(track));
      }

      const fadeSec = isCrossfadeTransition ? dspRef.current.crossfadeSeconds : 0;

      // Local lossless / audio file path
      if (track.isLocal && track.previewUrl) {
        setActiveStreamInfo(null);
        setResolvingAudio(false);
        try {
          await audioEngine.loadAndPlay(track.previewUrl, { crossfadeSeconds: fadeSec });
          if (playSessionRef.current === sessionId) {
            setIsPlaying(true);
            if (activePlaySessionMetaRef.current) {
              activePlaySessionMetaRef.current.lastTickAt = Date.now();
            }
          }
        } catch {
          if (playSessionRef.current === sessionId) {
            setIsPlaying(false);
            setAudioError("Tap Play to start local audio.");
          }
        }
        return;
      }

      const rawTier = resolveTargetQualityTier(dspRef.current.qualityMode);
      const desiredTier: StreamTierName =
        !supportsOpusPlayback() && rawTier !== "saver" ? "medium" : rawTier;
      activeTierRef.current = desiredTier;
      setResolvingAudio(true);

      let chosenUrl = track.previewUrl ?? null;
      let chosenTierInfo: ResolvedStreamTier | null = null;
      let resolveFailureMsg: string | null = null;
      let resolvedVideoId = track.videoId ?? null;
      const hadCachedEntry = resolvedMapRef.current.has(track.id);

      try {
        const resolved = await getOrResolveStream(
          track,
          desiredTier,
          false,
          resolveController.signal,
          false,
        );
        if (playSessionRef.current !== sessionId) return;

        const tierObj = pickTierFromResolved(resolved, desiredTier);
        if (tierObj?.streamUrl) {
          chosenUrl = tierObj.streamUrl;
          chosenTierInfo = tierObj;
          activeTierRef.current = tierObj.tier;
        }
        if (resolved?.found) {
          resolvedVideoId = resolved.videoId ?? resolvedVideoId;
          if (resolved.duration && resolved.duration > 10) {
            setDuration(resolved.duration);
          }
          if (
            resolved.videoId &&
            !(
              lyricsFetchedTrackRef.current?.id === track.id &&
              lyricsFetchedTrackRef.current.withVideoId
            )
          ) {
            lyricsFetchedTrackRef.current = { id: track.id, withVideoId: true };
            void fetchLyrics(track, resolved.videoId).then((ytRes) => {
              if (playSessionRef.current !== sessionId) return;
              if (ytRes.found && (ytRes.syncedLyrics || ytRes.plainLyrics)) {
                setLyricsMeta((prev) => {
                  if (prev?.syncedLyrics && !ytRes.syncedLyrics) return prev;
                  if (ytRes.syncedLyrics) {
                    setLyricsNodes(
                      parseLrc(
                        ytRes.syncedLyrics,
                        resolved.duration || track.durationMs / 1000,
                      ),
                    );
                  }
                  return ytRes;
                });
              }
            });
          }
        } else if (resolved?.error) {
          resolveFailureMsg = resolved.error;
        }
      } catch (err) {
        if ((err as Error)?.name === "AbortError" || playSessionRef.current !== sessionId) return;
      } finally {
        if (playSessionRef.current === sessionId) {
          setResolvingAudio(false);
        }
      }

      if (playSessionRef.current !== sessionId) return;
      setActiveStreamInfo(chosenTierInfo);

      if (!chosenUrl) {
        setIsPlaying(false);
        setAudioError(
          resolveFailureMsg?.toLowerCase().includes("bot") ||
            resolveFailureMsg?.toLowerCase().includes("sign in")
            ? "YouTube blocked server IP. Set YTDLP_COOKIES_B64 in Fly.io Secrets."
            : "No audio stream available for this track.",
        );
        return;
      }

      const effectiveQueue = newQueue && newQueue.length > 0 ? newQueue : queueRef.current;
      const trackWithVideo = resolvedVideoId && !track.videoId ? { ...track, videoId: resolvedVideoId } : track;

      try {
        await audioEngine.loadAndPlay(chosenUrl, {
          crossfadeSeconds: fadeSec,
          startAt,
        });
        if (playSessionRef.current === sessionId) {
          setIsPlaying(true);
          if (activePlaySessionMetaRef.current) {
            activePlaySessionMetaRef.current.lastTickAt = Date.now();
          }
          schedulePrefetch(trackWithVideo, effectiveQueue, desiredTier, sessionId);
          void topUpAutoplay(trackWithVideo);
        }
      } catch (err) {
        // P0-3: iOS Safari NotAllowedError must not trigger a duplicate backend yt-dlp resolve
        if ((err as DOMException)?.name === "NotAllowedError") {
          if (playSessionRef.current === sessionId) {
            setIsPlaying(false);
            setAudioError("Tap Play to start audio.");
          }
          return;
        }
        // P1-5: Force fresh server extract bypass only on actual stream load failure from stale cache
        if (hadCachedEntry && !track.isLocal && playSessionRef.current === sessionId) {
          resolvedMapRef.current.delete(track.id);
          try {
            const refreshed = await getOrResolveStream(
              track,
              desiredTier,
              true,
              resolveController.signal,
              false,
            );
            const retryTier = pickTierFromResolved(refreshed, desiredTier);
            if (playSessionRef.current === sessionId && retryTier?.streamUrl) {
              setActiveStreamInfo(retryTier);
              await audioEngine.loadAndPlay(retryTier.streamUrl, {
                crossfadeSeconds: fadeSec,
                startAt,
              });
              if (playSessionRef.current === sessionId) {
                setIsPlaying(true);
                if (activePlaySessionMetaRef.current) {
                  activePlaySessionMetaRef.current.lastTickAt = Date.now();
                }
                schedulePrefetch(trackWithVideo, effectiveQueue, desiredTier, sessionId);
                void topUpAutoplay(trackWithVideo);
              }
              return;
            }
          } catch {
            // Fall through to user-facing prompt
          }
        }
        if (playSessionRef.current === sessionId) {
          setIsPlaying(false);
          setAudioError("Tap Play to start audio.");
        }
      }
    },
    [finalizeActivePlayRecord, getOrResolveStream, schedulePrefetch, topUpAutoplay],
  );

  const nextTrack = useCallback(
    async (isCrossfade = false) => {
      const q = queueRef.current;
      const cur = currentTrackRef.current;
      if (q.length === 0) return;
      if (repeatRef.current === "one" && cur) {
        await playTrack(cur, undefined, isCrossfade, 0, "queue");
        return;
      }
      const idx = cur ? q.findIndex((t) => t.id === cur.id) : -1;
      const atEndOfQueue = !shuffleRef.current && idx >= 0 && idx === q.length - 1;

      if (atEndOfQueue && cur && autoplayRef.current && repeatRef.current === "off") {
        // Fase B 4.6: Never wrap back to track #1 when Autoplay is active; continue radio seamlessly
        setResolvingAudio(true);
        const added = await topUpAutoplay(cur, true);
        setResolvingAudio(false);
        if (added.length > 0) {
          await playTrack(added[0], undefined, isCrossfade, 0, "autoplay");
          return;
        }
      }

      if (shuffleRef.current && q.length > 1 && cur) {
        const picked = pickSmartNextTrack(cur, q);
        if (picked) {
          await playTrack(picked, undefined, isCrossfade, 0, picked.isAutoplay ? "autoplay" : "queue");
          return;
        }
      }

      const nextIdx = idx >= 0 ? (idx + 1) % q.length : 0;
      const candidate = q[nextIdx];
      await playTrack(candidate, undefined, isCrossfade, 0, candidate.isAutoplay ? "autoplay" : "queue");
    },
    [pickSmartNextTrack, playTrack, topUpAutoplay],
  );

  const prevTrack = useCallback(async () => {
    if (audioEngine.getCurrentTime() > 3) {
      audioEngine.seek(0);
      setCurrentTime(0);
      return;
    }
    const q = queueRef.current;
    const cur = currentTrackRef.current;
    if (q.length === 0) return;
    const idx = cur ? q.findIndex((t) => t.id === cur.id) : 0;
    const prevIdx = idx > 0 ? idx - 1 : q.length - 1;
    await playTrack(q[prevIdx], undefined, false, 0, "queue");
  }, [playTrack]);

  // Weak-signal stall auto-fallback: high -> medium -> saver at exact timestamp
  useEffect(() => {
    const unsubStall = audioEngine.onStall(() => {
      const cur = currentTrackRef.current;
      if (!cur || cur.isLocal) return;
      if (dspRef.current.qualityMode === "saver") return;

      const resolved = resolvedMapRef.current.get(cur.id)?.res;
      if (!resolved?.tiers) return;

      const order: StreamTierName[] = ["high", "medium", "saver"];
      const currentIdx = order.indexOf(activeTierRef.current);
      for (let i = currentIdx + 1; i < order.length; i += 1) {
        const candidateTier = order[i];
        const tierObj = resolved.tiers[candidateTier];
        if (tierObj?.streamUrl) {
          activeTierRef.current = candidateTier;
          setActiveStreamInfo(tierObj);
          setAutoDowngraded(true);
          void audioEngine.hotSwapTier(tierObj.streamUrl);
          break;
        }
      }
    });
    return () => unsubStall();
  }, []);

  // Wire time updates + 75% next-track prefetch + gapless crossfade trigger
  useEffect(() => {
    const unsubTime = audioEngine.onTimeUpdate((time, dur) => {
      setCurrentTime(time);
      if (dur > 0 && Math.abs(dur - durationRef.current) > 0.25) {
        setDuration(dur);
      }

      const cur = currentTrackRef.current;
      const q = queueRef.current;
      if (!cur || q.length <= 1 || dur <= 8) return;

      const idx = q.findIndex((t) => t.id === cur.id);
      const upcoming = idx >= 0 ? q[(idx + 1) % q.length] : null;
      if (!upcoming) return;

      // Safety backup prefetch at 35% progress if early delayed prefetch hasn't run yet
      const backupTarget = pickSmartNextTrack(cur, q) ?? upcoming;
      if (
        time / dur >= 0.35 &&
        !backupTarget.isLocal &&
        prefetchedTrackIdRef.current !== backupTarget.id
      ) {
        prefetchedTrackIdRef.current = backupTarget.id;
        const rawTier = resolveTargetQualityTier(dspRef.current.qualityMode);
        const tier: StreamTierName =
          !supportsOpusPlayback() && rawTier !== "saver" ? "medium" : rawTier;
        const ctrl = new AbortController();
        prefetchAbortRef.current = ctrl;
        void getOrResolveStream(backupTarget, tier, false, ctrl.signal, true).then((res) => {
          if (ctrl.signal.aborted) return;
          const tObj = pickTierFromResolved(res, tier);
          if (dspRef.current.qualityMode !== "saver" && !isAppleTouchDevice() && tObj?.streamUrl) {
            audioEngine.preload(tObj.streamUrl);
          }
        });
      }

      // Trigger smooth crossfade if configured (1-12s)
      const fade = dspRef.current.crossfadeSeconds;
      if (
        fade > 0 &&
        dur - time <= fade &&
        dur - time > 0.2 &&
        crossfadedTrackIdRef.current !== cur.id
      ) {
        crossfadedTrackIdRef.current = cur.id;
        void nextTrack(true);
      }
    });

    const unsubEnd = audioEngine.onEnded(() => {
      setIsPlaying(false);
      finalizeActivePlayRecord(false);
      void nextTrack(false);
    });

    return () => {
      unsubTime();
      unsubEnd();
    };
  }, [finalizeActivePlayRecord, getOrResolveStream, nextTrack, pickSmartNextTrack]);

  const updateDspSettings = useCallback((patch: Partial<DspSettings>) => {
    setDspSettings((prev) => {
      const next = { ...prev, ...patch };
      // Hot-swap quality immediately if user changes qualityMode manually on an active resolved track
      if (patch.qualityMode && patch.qualityMode !== prev.qualityMode) {
        const cur = currentTrackRef.current;
        if (cur && !cur.isLocal) {
          const resolved = resolvedMapRef.current.get(cur.id)?.res;
          const target = resolveTargetQualityTier(patch.qualityMode);
          const tierObj = resolved?.tiers?.[target];
          if (tierObj?.streamUrl && target !== activeTierRef.current) {
            activeTierRef.current = target;
            setActiveStreamInfo(tierObj);
            setAutoDowngraded(false);
            void audioEngine.hotSwapTier(tierObj.streamUrl);
          }
        }
      }
      return next;
    });
  }, []);

  const togglePlay = useCallback(async () => {
    if (!currentTrack) return;
    audioEngine.unlockDecks();
    setAudioError(null);
    if (isPlaying) {
      if (activePlaySessionMetaRef.current?.lastTickAt) {
        activePlaySessionMetaRef.current.accumulatedMs +=
          Date.now() - activePlaySessionMetaRef.current.lastTickAt;
        activePlaySessionMetaRef.current.lastTickAt = null;
      }
      audioEngine.pause();
      setIsPlaying(false);
      return;
    }
    try {
      if (audioEngine.getDuration() > 0) {
        await audioEngine.play();
        if (activePlaySessionMetaRef.current) {
          activePlaySessionMetaRef.current.lastTickAt = Date.now();
        }
        setIsPlaying(true);
      } else {
        await playTrack(currentTrack, undefined, false, resumeStartAtRef.current);
      }
    } catch {
      setIsPlaying(false);
      setAudioError("Unable to play audio stream.");
    }
  }, [currentTrack, isPlaying, playTrack]);

  const seek = useCallback((seconds: number) => {
    if (audioEngine.getDuration() > 0) {
      audioEngine.seek(seconds);
    } else {
      resumeStartAtRef.current = seconds;
    }
    setCurrentTime(seconds);
  }, []);

  const setVolume = useCallback((vol: number) => {
    const clamped = Math.max(0, Math.min(1, vol));
    audioEngine.setVolume(clamped);
    setVolumeState(clamped);
  }, []);

  const toggleFavorite = useCallback((track: Track) => {
    setFavorites((prev) => {
      const exists = prev.some((t) => t.id === track.id);
      setTasteProfile(recordTrackFavorite(track, !exists));
      return exists ? prev.filter((t) => t.id !== track.id) : [track, ...prev];
    });
  }, []);

  const deleteHistoryEntry = useCallback(async (id: string) => {
    setHistoryRecords((prev) => {
      const next = prev.filter((r) => r.id !== id);
      setRecentlyPlayed(getUniqueRecentTracksFromHistory(next, 16));
      return next;
    });
    await deletePlayRecordIds([id]);
    void deleteRemoteHistory(id);
  }, []);

  const clearAllHistory = useCallback(async () => {
    setHistoryRecords([]);
    setRecentlyPlayed([]);
    await clearAllPlayHistory();
    void deleteRemoteHistory();
  }, []);

  const recommendationMetrics = useMemo(
    () => computeRecommendationMetrics(historyRecords),
    [historyRecords],
  );

  const resetTasteProfile = useCallback(() => {
    setTasteProfile(clearTasteProfile());
  }, []);

  const isFavorite = useCallback(
    (trackId: string) => favorites.some((t) => t.id === trackId),
    [favorites],
  );

  const addLocalFiles = useCallback(
    (files: FileList | File[]) => {
      const fileArray = Array.from(files);
      const valid = fileArray.filter(
        (f) =>
          f.type.startsWith("audio/") ||
          /\.(flac|alac|wav|m4a|mp3|ogg|aac)$/i.test(f.name),
      );
      if (valid.length === 0) return;

      const created: Track[] = valid.map((file, idx) => {
        const cleanName = file.name.replace(/\.[^.]+$/, "");
        const parts = cleanName.split(" - ");
        const artist = parts.length > 1 ? parts[0].trim() : "Local Library";
        const title = parts.length > 1 ? parts.slice(1).join(" - ").trim() : cleanName;
        const isLossless = /\.(flac|alac|wav)$/i.test(file.name);
        const objectUrl = URL.createObjectURL(file);

        return {
          id: `local-${Date.now()}-${idx}-${file.name}`,
          title,
          artist,
          album: "Local File",
          artworkUrl: "",
          artworkUrlHiRes: "",
          proxiedArtworkUrl: "",
          previewUrl: objectUrl,
          durationMs: 180000,
          genre: isLossless ? "Lossless Audio" : "Local Audio",
          isLocal: true,
          audioBadge: isLossless ? "Lossless" : "High Quality Opus",
        };
      });

      setLocalTracks((prev) => [...created, ...prev]);
      if (created[0]) {
        void playTrack(created[0], [...created, ...localTracks]);
      }
    },
    [localTracks, playTrack],
  );

  const value = useMemo<PlayerContextValue>(
    () => ({
      theme,
      toggleTheme,
      uiMode,
      setUiMode,
      isTvMode,
      lavaLampEnabled,
      setLavaLampEnabled,
      autoplayEnabled,
      setAutoplayEnabled,
      activeTab,
      setActiveTab,
      librarySection,
      setLibrarySection,
      openHistoryPage,
      selectedCollection,
      openCollection,
      closeCollection,
      selectedArtist,
      openArtist,
      closeArtist,
      shuffleEnabled,
      toggleShuffle,
      repeatMode,
      cycleRepeatMode,
      currentTrack,
      queue,
      recentlyPlayed,
      historyRecords,
      deleteHistoryEntry,
      clearAllHistory,
      recommendationMetrics,
      favorites,
      localTracks,
      isPlaying,
      resolvingAudio,
      isBuffering,
      duration,
      volume,
      isNowPlayingOpen,
      setNowPlayingOpen,
      isLyricsOpen,
      setLyricsOpen,
      isQueueOpen,
      setQueueOpen,
      palette,
      lyricsNodes,
      lyricsMeta,
      lyricsLoading,
      audioError,
      dspSettings,
      updateDspSettings,
      activeStreamInfo,
      autoDowngraded,
      playTrack,
      togglePlay,
      nextTrack: () => nextTrack(false),
      prevTrack,
      seek,
      setVolume,
      toggleFavorite,
      isFavorite,
      addLocalFiles,
      tasteProfile,
      resetTasteProfile,
    }),
    [
      theme,
      toggleTheme,
      uiMode,
      setUiMode,
      isTvMode,
      lavaLampEnabled,
      autoplayEnabled,
      activeTab,
      setActiveTab,
      librarySection,
      openHistoryPage,
      selectedCollection,
      openCollection,
      closeCollection,
      selectedArtist,
      openArtist,
      closeArtist,
      shuffleEnabled,
      toggleShuffle,
      repeatMode,
      cycleRepeatMode,
      currentTrack,
      queue,
      recentlyPlayed,
      historyRecords,
      deleteHistoryEntry,
      clearAllHistory,
      recommendationMetrics,
      favorites,
      localTracks,
      isPlaying,
      resolvingAudio,
      isBuffering,
      duration,
      volume,
      isNowPlayingOpen,
      isLyricsOpen,
      isQueueOpen,
      palette,
      lyricsNodes,
      lyricsMeta,
      lyricsLoading,
      audioError,
      dspSettings,
      updateDspSettings,
      activeStreamInfo,
      autoDowngraded,
      playTrack,
      togglePlay,
      nextTrack,
      prevTrack,
      seek,
      setVolume,
      toggleFavorite,
      isFavorite,
      addLocalFiles,
      tasteProfile,
      resetTasteProfile,
    ],
  );

  const timeValue = useMemo<PlaybackTimeValue>(
    () => ({ currentTime, duration }),
    [currentTime, duration],
  );

  return (
    <PlayerContext.Provider value={value}>
      <PlaybackTimeContext.Provider value={timeValue}>{children}</PlaybackTimeContext.Provider>
    </PlayerContext.Provider>
  );
};

export function usePlayer(): PlayerContextValue {
  const ctx = useContext(PlayerContext);
  if (!ctx) {
    throw new Error("usePlayer must be used inside PlayerProvider");
  }
  return ctx;
}

export function usePlaybackTime(): PlaybackTimeValue {
  return useContext(PlaybackTimeContext);
}
