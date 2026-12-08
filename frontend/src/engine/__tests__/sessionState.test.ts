import { describe, expect, it, beforeEach } from "vitest";
import {
  loadPlayerSession,
  PLAYER_SESSION_KEY,
  savePlayerSession,
} from "../sessionState";
import type { Track } from "../../types/music";

const SAMPLE_TRACK: Track = {
  id: "123",
  title: "Starboy",
  artist: "The Weeknd",
  album: "Starboy",
  artworkUrl: "https://example.com/a.jpg",
  artworkUrlHiRes: "https://example.com/b.jpg",
  proxiedArtworkUrl: "/api/artwork?url=x",
  durationMs: 230000,
};

describe("sessionState", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it("returns null on a fresh session (no hardcoded Now Playing)", () => {
    expect(loadPlayerSession()).toBeNull();
  });

  it("persists and restores latest played track with exact length and position", () => {
    savePlayerSession({
      currentTrack: SAMPLE_TRACK,
      queue: [SAMPLE_TRACK],
      recentlyPlayed: [SAMPLE_TRACK],
      currentTime: 84.5,
      duration: 230.4,
    });

    const restored = loadPlayerSession();
    expect(restored).not.toBeNull();
    expect(restored?.currentTrack?.id).toBe("123");
    expect(restored?.duration).toBeCloseTo(230.4, 2);
    expect(restored?.currentTime).toBeCloseTo(84.5, 2);
  });

  it("ignores local blob tracks so stale object URLs are never restored", () => {
    savePlayerSession({
      currentTrack: { ...SAMPLE_TRACK, isLocal: true },
      queue: [],
      recentlyPlayed: [],
      currentTime: 10,
      duration: 180,
    });
    expect(window.sessionStorage.getItem(PLAYER_SESSION_KEY)).toBeNull();
    expect(loadPlayerSession()).toBeNull();
  });
});
