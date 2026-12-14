import { beforeEach, describe, expect, it } from "vitest";
import {
  clearTasteProfile,
  getTopArtists,
  getTopGenres,
  loadTasteProfile,
  recordArtistVisit,
  recordTrackFavorite,
  recordTrackPlay,
} from "../tasteEngine";
import type { Track } from "../../types/music";

const TRACK_A: Track = {
  id: "a1",
  title: "Satu Bulan",
  artist: "Bernadya",
  artistId: "UCUn9Xjvg8fwqpa58-_XO6zw",
  album: "Sialnya",
  artworkUrl: "https://example.com/a.jpg",
  artworkUrlHiRes: "https://example.com/a3000.jpg",
  proxiedArtworkUrl: "/api/artwork?url=a",
  durationMs: 200000,
  genre: "Pop",
};

const TRACK_B: Track = {
  ...TRACK_A,
  id: "b1",
  title: "To the Bone",
  artist: "Pamungkas",
  artistId: "UC123",
  genre: "Indie",
};

describe("tasteEngine", () => {
  beforeEach(() => {
    if (!window.localStorage) {
      const store = new Map<string, string>();
      const mockStorage: Storage = {
        get length() {
          return store.size;
        },
        clear: () => store.clear(),
        getItem: (k: string) => store.get(k) ?? null,
        key: (i: number) => Array.from(store.keys())[i] ?? null,
        removeItem: (k: string) => {
          store.delete(k);
        },
        setItem: (k: string, v: string) => {
          store.set(k, String(v));
        },
      };
      Object.defineProperty(window, "localStorage", { value: mockStorage, configurable: true });
      Object.defineProperty(globalThis, "localStorage", { value: mockStorage, configurable: true });
    }
    window.localStorage.clear();
  });

  it("ranks played and favorited artists and genres accurately", () => {
    recordTrackPlay(TRACK_A);
    recordTrackPlay(TRACK_B);
    recordTrackFavorite(TRACK_B, true);
    recordArtistVisit({ id: "UC123", name: "Pamungkas" });

    const profile = loadTasteProfile();
    const topArtists = getTopArtists(profile, 3);
    const topGenres = getTopGenres(profile, 3);

    expect(profile.playCount).toBe(2);
    expect(topArtists[0].name).toBe("Pamungkas");
    expect(topArtists[0].score).toBeCloseTo(8.5, 2);
    expect(topArtists[1].name).toBe("Bernadya");
    expect(topGenres[0]).toBe("Indie");
  });

  it("resets cleanly on clearTasteProfile", () => {
    recordTrackPlay(TRACK_A);
    const cleared = clearTasteProfile();
    expect(cleared.playCount).toBe(0);
    expect(getTopArtists(cleared)).toHaveLength(0);
  });
});
