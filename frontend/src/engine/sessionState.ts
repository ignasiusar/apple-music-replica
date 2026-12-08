import type { Track } from "../types/music";

export const PLAYER_SESSION_KEY = "appmus_session_player_v1";

export interface PlayerSessionSnapshot {
  currentTrack: Track | null;
  queue: Track[];
  recentlyPlayed: Track[];
  currentTime: number;
  duration: number;
}

export function loadPlayerSession(): PlayerSessionSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(PLAYER_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PlayerSessionSnapshot>;
    const currentTrack =
      parsed.currentTrack && !parsed.currentTrack.isLocal ? parsed.currentTrack : null;
    if (!currentTrack) return null;

    const duration =
      typeof parsed.duration === "number" && parsed.duration > 0
        ? parsed.duration
        : currentTrack.durationMs / 1000;
    const rawTime =
      typeof parsed.currentTime === "number" && parsed.currentTime >= 0
        ? parsed.currentTime
        : 0;

    return {
      currentTrack,
      queue: Array.isArray(parsed.queue) ? parsed.queue.filter((t) => !t.isLocal) : [currentTrack],
      recentlyPlayed: Array.isArray(parsed.recentlyPlayed)
        ? parsed.recentlyPlayed.filter((t) => !t.isLocal)
        : [currentTrack],
      currentTime: Math.min(rawTime, Math.max(0, duration - 0.5)),
      duration,
    };
  } catch {
    return null;
  }
}

export function savePlayerSession(snapshot: PlayerSessionSnapshot): void {
  if (typeof window === "undefined") return;
  try {
    if (!snapshot.currentTrack || snapshot.currentTrack.isLocal) {
      window.sessionStorage.removeItem(PLAYER_SESSION_KEY);
      return;
    }
    const clean: PlayerSessionSnapshot = {
      currentTrack: snapshot.currentTrack,
      queue: snapshot.queue.filter((t) => !t.isLocal).slice(0, 50),
      recentlyPlayed: snapshot.recentlyPlayed.filter((t) => !t.isLocal).slice(0, 16),
      currentTime: snapshot.currentTime,
      duration: snapshot.duration,
    };
    window.sessionStorage.setItem(PLAYER_SESSION_KEY, JSON.stringify(clean));
  } catch {
    // Ignore storage quota errors
  }
}
