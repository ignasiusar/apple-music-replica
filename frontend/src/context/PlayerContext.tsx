import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { audioEngine } from "../engine/audioEngine";
import { DEFAULT_PALETTE, extractPaletteFromImage } from "../engine/colorExtractor";
import { EQ_PRESETS, resolveTargetQualityTier } from "../engine/dspPresets";
import { parseLrc } from "../engine/lrcParser";
import { loadPlayerSession, savePlayerSession } from "../engine/sessionState";
import {
  clearTasteProfile,
  loadTasteProfile,
  recordArtistVisit,
  recordTrackFavorite,
  recordTrackPlay,
  type TasteProfile,
} from "../engine/tasteEngine";
import { fetchLyrics, resolveFullStream } from "../services/api";
import type {
  ArtistItem,
  CollectionSummary,
  DspSettings,
  LyricNode,
  LyricsResponse,
  NavTab,
  PaletteColors,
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
  activeTab: NavTab;
  setActiveTab: (tab: NavTab) => void;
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
  favorites: Track[];
  localTracks: Track[];
  isPlaying: boolean;
  resolvingAudio: boolean;
  duration: number;
  volume: number;
  isNowPlayingOpen: boolean;
  setNowPlayingOpen: (open: boolean) => void;
  isLyricsOpen: boolean;
  setLyricsOpen: (open: boolean) => void;
  palette: PaletteColors;
  lyricsNodes: LyricNode[];
  lyricsMeta: LyricsResponse | null;
  lyricsLoading: boolean;
  audioError: string | null;
  dspSettings: DspSettings;
  updateDspSettings: (patch: Partial<DspSettings>) => void;
  activeStreamInfo: ResolvedStreamTier | null;
  autoDowngraded: boolean;
  playTrack: (track: Track, newQueue?: Track[]) => Promise<void>;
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
  const [activeTab, setActiveTabState] = useState<NavTab>("home");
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
  const [favorites, setFavorites] = useState<Track[]>([]);
  const [localTracks, setLocalTracks] = useState<Track[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [resolvingAudio, setResolvingAudio] = useState(false);
  const [currentTime, setCurrentTime] = useState(() => initialSession?.currentTime ?? 0);
  const [duration, setDuration] = useState(() => initialSession?.duration ?? 0);
  const [volume, setVolumeState] = useState(0.85);
  const [isNowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [isLyricsOpen, setLyricsOpen] = useState(false);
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
  const resumeStartAtRef = useRef<number>(initialSession?.currentTime ?? 0);
  const shuffleRef = useRef<boolean>(shuffleEnabled);
  const repeatRef = useRef<"off" | "all" | "one">(repeatMode);
  const dspRef = useRef<DspSettings>(dspSettings);
  const playSessionRef = useRef<number>(0);
  const streamResolveControllerRef = useRef<AbortController | null>(null);
  const prefetchTimerRef = useRef<number | null>(null);
  const resolvedMapRef = useRef<Map<string, { res: ResolvedStreamResponse; resolvedAt: number }>>(
    new Map(),
  );
  const lyricsFetchedTrackRef = useRef<{ id: string; withVideoId: boolean } | null>(null);
  const activeTierRef = useRef<StreamTierName>("high");
  const prefetchedTrackIdRef = useRef<string | null>(null);
  const crossfadedTrackIdRef = useRef<string | null>(null);

  queueRef.current = queue;
  currentTrackRef.current = currentTrack;
  currentTimeRef.current = currentTime;
  durationRef.current = duration;
  recentlyPlayedRef.current = recentlyPlayed;
  shuffleRef.current = shuffleEnabled;
  repeatRef.current = repeatMode;
  dspRef.current = dspSettings;

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
  }, [theme]);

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
      const res = await resolveFullStream(track, targetTier, signal);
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
    return (
      resolved.tiers[desiredTier] ??
      resolved.selectedTier ??
      resolved.tiers.high ??
      resolved.tiers.medium ??
      resolved.tiers.saver ??
      null
    );
  };

  const preloadNeighborTracks = useCallback(
    (activeTrack: Track, list: Track[], desiredTier: StreamTierName) => {
      if (list.length <= 1 || dspRef.current.qualityMode === "saver") return;
      const idx = list.findIndex((t) => t.id === activeTrack.id);
      const nextItem = idx >= 0 ? list[(idx + 1) % list.length] : null;
      if (!nextItem || nextItem.isLocal || nextItem.id === activeTrack.id) return;

      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current);
      }
      const sessionId = playSessionRef.current;
      prefetchTimerRef.current = window.setTimeout(() => {
        prefetchTimerRef.current = null;
        if (
          playSessionRef.current !== sessionId ||
          currentTrackRef.current?.id !== activeTrack.id
        ) return;

        void getOrResolveStream(nextItem, desiredTier).then((res) => {
          if (
            playSessionRef.current !== sessionId ||
            currentTrackRef.current?.id !== activeTrack.id ||
            dspRef.current.qualityMode === "saver"
          ) return;
          const tierObj = pickTierFromResolved(res, desiredTier);
          if (tierObj?.streamUrl) {
            prefetchedTrackIdRef.current = nextItem.id;
            audioEngine.preload(tierObj.streamUrl);
          }
        }).catch(() => {
          // Prefetch is best-effort; playback resolves the track on demand.
        });
      }, 10_000);
    },
    [getOrResolveStream],
  );

  const playTrack = useCallback(
    async (
      track: Track,
      newQueue?: Track[],
      isCrossfadeTransition = false,
      startAt = 0,
    ) => {
      const sessionId = ++playSessionRef.current;
      streamResolveControllerRef.current?.abort();
      if (prefetchTimerRef.current !== null) {
        window.clearTimeout(prefetchTimerRef.current);
        prefetchTimerRef.current = null;
      }
      const resolveController = new AbortController();
      streamResolveControllerRef.current = resolveController;
      resumeStartAtRef.current = 0;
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
          if (playSessionRef.current === sessionId) setIsPlaying(true);
        } catch {
          if (playSessionRef.current === sessionId) {
            setIsPlaying(false);
            setAudioError("Tap Play to start local audio.");
          }
        }
        return;
      }

      // Phase 3: Full-Length Audio Stream Resolution (yt-dlp Topic/Official Audio)
      const desiredTier = resolveTargetQualityTier(dspRef.current.qualityMode);
      activeTierRef.current = desiredTier;
      setResolvingAudio(true);

      let chosenUrl = track.previewUrl ?? null;
      let chosenTierInfo: ResolvedStreamTier | null = null;
      let resolveFailureMsg: string | null = null;
      const hadCachedEntry = resolvedMapRef.current.has(track.id);

      try {
        const resolved = await getOrResolveStream(track, desiredTier, false, resolveController.signal);
        if (playSessionRef.current !== sessionId) return;

        const tierObj = pickTierFromResolved(resolved, desiredTier);
        if (tierObj?.streamUrl) {
          chosenUrl = tierObj.streamUrl;
          chosenTierInfo = tierObj;
          activeTierRef.current = tierObj.tier;
        }
        if (resolved?.found) {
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
      } catch {
        // Fall back to iTunes previewUrl cleanly if stream resolution errors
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

      try {
        await audioEngine.loadAndPlay(chosenUrl, {
          crossfadeSeconds: fadeSec,
          startAt,
        });
        if (playSessionRef.current === sessionId) {
          setIsPlaying(true);
          const effectiveQueue = newQueue && newQueue.length > 0 ? newQueue : queueRef.current;
          preloadNeighborTracks(track, effectiveQueue, desiredTier);
        }
      } catch {
        // Retry once with a fresh stream token if cached entry may have expired (404/502)
        if (hadCachedEntry && !track.isLocal && playSessionRef.current === sessionId) {
          resolvedMapRef.current.delete(track.id);
          try {
            const refreshed = await getOrResolveStream(track, desiredTier, true, resolveController.signal);
            const retryTier = pickTierFromResolved(refreshed, desiredTier);
            if (playSessionRef.current === sessionId && retryTier?.streamUrl) {
              setActiveStreamInfo(retryTier);
              await audioEngine.loadAndPlay(retryTier.streamUrl, {
                crossfadeSeconds: fadeSec,
                startAt,
              });
              if (playSessionRef.current === sessionId) {
                setIsPlaying(true);
                const effectiveQueue = newQueue && newQueue.length > 0 ? newQueue : queueRef.current;
                preloadNeighborTracks(track, effectiveQueue, desiredTier);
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
    [getOrResolveStream, preloadNeighborTracks],
  );

  const nextTrack = useCallback(
    async (isCrossfade = false) => {
      const q = queueRef.current;
      const cur = currentTrackRef.current;
      if (q.length === 0) return;
      if (repeatRef.current === "one" && cur) {
        await playTrack(cur, undefined, isCrossfade, 0);
        return;
      }
      const idx = cur ? q.findIndex((t) => t.id === cur.id) : -1;
      let nextIdx = idx >= 0 ? (idx + 1) % q.length : 0;
      if (shuffleRef.current && q.length > 1) {
        do {
          nextIdx = Math.floor(Math.random() * q.length);
        } while (nextIdx === idx);
      }
      await playTrack(q[nextIdx], undefined, isCrossfade);
    },
    [playTrack],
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
    await playTrack(q[prevIdx]);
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

      // Safety backup prefetch at 35% progress if early neighbor preload hadn't buffered standby deck yet
      if (
        time / dur >= 0.75 &&
        !upcoming.isLocal &&
        prefetchedTrackIdRef.current !== upcoming.id
      ) {
        prefetchedTrackIdRef.current = upcoming.id;
        const tier = resolveTargetQualityTier(dspRef.current.qualityMode);
        void getOrResolveStream(upcoming, tier).then((res) => {
          const tObj = pickTierFromResolved(res, tier);
          if (
            currentTrackRef.current?.id === cur.id &&
            dspRef.current.qualityMode !== "saver" &&
            tObj?.streamUrl
          ) {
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
      void nextTrack(false);
    });

    return () => {
      unsubTime();
      unsubEnd();
    };
  }, [getOrResolveStream, nextTrack]);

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
    setAudioError(null);
    if (isPlaying) {
      audioEngine.pause();
      setIsPlaying(false);
      return;
    }
    try {
      if (audioEngine.getDuration() > 0) {
        await audioEngine.play();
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
      activeTab,
      setActiveTab,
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
      favorites,
      localTracks,
      isPlaying,
      resolvingAudio,
      duration,
      volume,
      isNowPlayingOpen,
      setNowPlayingOpen,
      isLyricsOpen,
      setLyricsOpen,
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
      activeTab,
      setActiveTab,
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
      favorites,
      localTracks,
      isPlaying,
      resolvingAudio,
      duration,
      volume,
      isNowPlayingOpen,
      isLyricsOpen,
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
