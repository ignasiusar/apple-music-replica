import { areFamiliesAdjacent, normalizeGenreFamily } from "./tasteEngine";
import type { PlayRecord, RecommendationMetrics, Track } from "../types/music";

const DB_NAME = "appmus_history_db";
const STORE_NAME = "plays";
const FALLBACK_KEY = "appmus_history_fallback_v1";
const MAX_HISTORY_RECORDS = 5000;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openHistoryDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
            store.createIndex("startedAt", "startedAt", { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

function loadFallback(): PlayRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(FALLBACK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveFallback(items: PlayRecord[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(FALLBACK_KEY, JSON.stringify(items.slice(0, 200)));
  } catch {
    // Ignore storage quota errors
  }
}

export async function loadPlayHistory(limit = 500): Promise<PlayRecord[]> {
  const db = await openHistoryDb();
  if (!db) {
    return loadFallback().sort((a, b) => b.startedAt - a.startedAt).slice(0, limit);
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const index = store.index("startedAt");
      const out: PlayRecord[] = [];
      const req = index.openCursor(null, "prev");
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor && out.length < limit) {
          out.push(cursor.value as PlayRecord);
          cursor.continue();
        } else {
          resolve(out);
        }
      };
      req.onerror = () => resolve(loadFallback());
    } catch {
      resolve(loadFallback());
    }
  });
}

export async function putPlayRecords(records: PlayRecord[]): Promise<void> {
  if (records.length === 0) return;
  const db = await openHistoryDb();
  if (!db) {
    const existing = loadFallback();
    const map = new Map<string, PlayRecord>();
    [...records, ...existing].forEach((r) => map.set(r.id, r));
    saveFallback(Array.from(map.values()).sort((a, b) => b.startedAt - a.startedAt));
    return;
  }

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      records.forEach((rec) => store.put(rec));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });

  // Trim old rows past 5000 cap asynchronously
  const all = await loadPlayHistory(MAX_HISTORY_RECORDS + 200);
  if (all.length > MAX_HISTORY_RECORDS) {
    const dropIds = all.slice(MAX_HISTORY_RECORDS).map((r) => r.id);
    await deletePlayRecordIds(dropIds);
  }
}

export async function deletePlayRecordIds(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await openHistoryDb();
  if (!db) {
    const idSet = new Set(ids);
    saveFallback(loadFallback().filter((r) => !idSet.has(r.id)));
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      ids.forEach((id) => store.delete(id));
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearAllPlayHistory(): Promise<void> {
  const db = await openHistoryDb();
  saveFallback([]);
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function getUniqueRecentTracksFromHistory(records: PlayRecord[], limit = 16): Track[] {
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const r of records) {
    if (seen.has(r.trackId)) continue;
    seen.add(r.trackId);
    out.push(r.track);
    if (out.length >= limit) break;
  }
  return out;
}

export interface HistoryGroup {
  label: "Today" | "Yesterday" | "This Week" | "Older";
  records: PlayRecord[];
}

export function groupHistoryByDate(records: PlayRecord[], nowMs = Date.now()): HistoryGroup[] {
  const startOfToday = new Date(nowMs);
  startOfToday.setHours(0, 0, 0, 0);
  const todayStart = startOfToday.getTime();
  const yesterdayStart = todayStart - 86400_000;
  const weekStart = todayStart - 6 * 86400_000;

  const groups: Record<HistoryGroup["label"], PlayRecord[]> = {
    Today: [],
    Yesterday: [],
    "This Week": [],
    Older: [],
  };

  for (const rec of records) {
    if (rec.startedAt >= todayStart) groups.Today.push(rec);
    else if (rec.startedAt >= yesterdayStart) groups.Yesterday.push(rec);
    else if (rec.startedAt >= weekStart) groups["This Week"].push(rec);
    else groups.Older.push(rec);
  }

  return (["Today", "Yesterday", "This Week", "Older"] as const)
    .filter((label) => groups[label].length > 0)
    .map((label) => ({ label, records: groups[label] }));
}

export function computeRecommendationMetrics(records: PlayRecord[]): RecommendationMetrics {
  const orderedAsc = [...records].sort((a, b) => a.startedAt - b.startedAt);
  const autoplayIndices = orderedAsc
    .map((r, i) => (r.source === "autoplay" || r.source === "radio" ? i : -1))
    .filter((i) => i >= 0);

  if (autoplayIndices.length === 0) {
    return {
      autoplayCount: 0,
      genreContinuityPct: 100,
      earlySkipRatePct: 0,
      repeatRatePct: 0,
      avgAutoplayStreak: 0,
    };
  }

  let genreChecked = 0;
  let genreContinuous = 0;
  let earlySkips = 0;
  let repeats = 0;

  autoplayIndices.forEach((idx) => {
    const cur = orderedAsc[idx];
    if (cur.skippedEarly) earlySkips += 1;
    const prev = idx > 0 ? orderedAsc[idx - 1] : null;
    if (prev) {
      const f1 = cur.track.genreFamily || normalizeGenreFamily(cur.track.genre);
      const f2 = prev.track.genreFamily || normalizeGenreFamily(prev.track.genre);
      if (f1 && f2) {
        genreChecked += 1;
        if (areFamiliesAdjacent(f1, f2)) genreContinuous += 1;
      }
    }
    const window50 = orderedAsc.slice(Math.max(0, idx - 50), idx);
    if (window50.some((w) => w.trackId === cur.trackId)) {
      repeats += 1;
    }
  });

  // Compute average streak length of consecutive autoplay/radio plays
  const streaks: number[] = [];
  let streak = 0;
  for (const r of orderedAsc) {
    if ((r.source === "autoplay" || r.source === "radio") && !r.skippedEarly) {
      streak += 1;
    } else if (streak > 0) {
      streaks.push(streak);
      streak = 0;
    }
  }
  if (streak > 0) streaks.push(streak);
  const avgStreak = streaks.length > 0 ? streaks.reduce((a, b) => a + b, 0) / streaks.length : 0;

  const total = autoplayIndices.length;
  return {
    autoplayCount: total,
    genreContinuityPct: genreChecked > 0 ? Math.round((genreContinuous / genreChecked) * 100) : 100,
    earlySkipRatePct: Math.round((earlySkips / total) * 100),
    repeatRatePct: Math.round((repeats / total) * 100),
    avgAutoplayStreak: Number(avgStreak.toFixed(1)),
  };
}
