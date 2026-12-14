import React, { useMemo, useRef, useState } from "react";
import { Clock, Disc3, Heart, Infinity as InfinityIcon, ListMusic, Play, Trash2, UploadCloud } from "lucide-react";
import { usePlayer } from "../context/PlayerContext";
import { PageHeader } from "../components/common/PageHeader";
import { TrackRow } from "../components/common/TrackCard";
import type { LibrarySection, PlayRecord, Track } from "../types/music";

const SECTIONS: Array<{ id: LibrarySection; label: string }> = [
  { id: "favorites", label: "Favorites" },
  { id: "history", label: "History" },
  { id: "queue", label: "Queue" },
  { id: "local", label: "Local FLAC/MP3" },
];

type HistoryBucket = "Hari ini" | "Kemarin" | "Minggu ini" | "Lebih lama";

function getHistoryBucket(startedAt: number, now: number): HistoryBucket {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();
  const yesterdayMs = todayMs - 86_400_000;
  const weekMs = todayMs - 7 * 86_400_000;

  if (startedAt >= todayMs) return "Hari ini";
  if (startedAt >= yesterdayMs) return "Kemarin";
  if (startedAt >= weekMs) return "Minggu ini";
  return "Lebih lama";
}

function formatPlayedTime(epochMs: number): string {
  try {
    return new Date(epochMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

export const LibraryView: React.FC = () => {
  const {
    librarySection,
    setLibrarySection,
    queue,
    favorites,
    localTracks,
    historyRecords,
    deleteHistoryEntry,
    clearAllHistory,
    addLocalFiles,
    playTrack,
    isTvMode,
  } = usePlayer();
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files?.length) {
      addLocalFiles(e.dataTransfer.files);
      setLibrarySection("local");
    }
  };

  const groupedHistory = useMemo(() => {
    const now = Date.now();
    const order: HistoryBucket[] = ["Hari ini", "Kemarin", "Minggu ini", "Lebih lama"];
    const map = new Map<HistoryBucket, PlayRecord[]>();
    for (const b of order) map.set(b, []);
    for (const rec of historyRecords) {
      const bucket = getHistoryBucket(rec.startedAt, now);
      map.get(bucket)?.push(rec);
    }
    return order
      .map((bucket) => ({ bucket, items: map.get(bucket) ?? [] }))
      .filter((g) => g.items.length > 0);
  }, [historyRecords]);

  const queueSplit = useMemo(() => {
    const manual: Track[] = [];
    const autoplay: Track[] = [];
    for (const t of queue) {
      if (t.isAutoplay) autoplay.push(t);
      else manual.push(t);
    }
    return { manual, autoplay };
  }, [queue]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Library"
        subtitle="Favorites, listening history, active queue, and local lossless audio."
        rightSlot={
          !isTvMode ? (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#FA243C] dark:bg-[#FA2D48] text-white text-sm font-semibold shadow-md hover:opacity-90 transition"
            >
              <UploadCloud className="w-4 h-4" />
              <span className="hidden sm:inline">Import Local Audio</span>
            </button>
          ) : undefined
        }
      />

      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.flac,.alac,.wav,.m4a,.mp3"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            addLocalFiles(e.target.files);
            setLibrarySection("local");
          }
        }}
      />

      {/* Section Filter Pills */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            data-focusable="true"
            onClick={() => setLibrarySection(s.id)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition ${
              librarySection === s.id
                ? "bg-zinc-900 text-white dark:bg-white dark:text-black"
                : "bg-zinc-100 text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* Local Lossless Dropzone (shown in local section on non-TV) */}
      {!isTvMode && librarySection === "local" && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`rounded-2xl border-2 border-dashed p-5 text-center transition ${
            isDragging
              ? "border-[#FA2D48] bg-[#FA2D48]/10"
              : "border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-[#1C1C1E]/60"
          }`}
        >
          <p className="text-sm font-medium">
            Drag & drop local <span className="font-semibold">.flac, .alac, .wav, .m4a, .mp3</span> files here
          </p>
          <p className="text-xs text-zinc-500 mt-1">
            Plays bit-accurately through the Web Audio graph and drives the Lava Lamp shader.
          </p>
        </div>
      )}

      {/* Favorites */}
      {librarySection === "favorites" && (
        <div className="space-y-1">
          {favorites.length === 0 ? (
            <div className="py-12 text-center text-zinc-500">
              <Heart className="w-8 h-8 mx-auto mb-2 opacity-40" />
              <p className="text-sm">Tap the heart inside Now Playing to save favorites here.</p>
            </div>
          ) : (
            favorites.map((t, idx) => (
              <TrackRow key={t.id} track={t} index={idx} queue={favorites} source="library" />
            ))
          )}
        </div>
      )}

      {/* History */}
      {librarySection === "history" && (
        <div className="space-y-5">
          {historyRecords.length > 0 && (
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                {historyRecords.length} {historyRecords.length === 1 ? "play" : "plays"} recorded
              </p>
              <button
                type="button"
                data-focusable="true"
                onClick={() => void clearAllHistory()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold text-rose-500 bg-rose-500/10 hover:bg-rose-500/20 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear All
              </button>
            </div>
          )}

          {groupedHistory.length === 0 ? (
            <div className="py-12 text-center text-zinc-500">
              <Clock className="w-8 h-8 mx-auto mb-2 opacity-40" />
              <p className="text-sm">No listening history yet. Play a track to start building your history.</p>
            </div>
          ) : (
            groupedHistory.map((group) => {
              const groupTracks = group.items.map((r) => r.track);
              return (
                <section key={group.bucket} className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                      {group.bucket}
                    </h2>
                    <button
                      type="button"
                      data-focusable="true"
                      onClick={() => void playTrack(groupTracks[0], groupTracks, false, 0, "library")}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#FA243C] dark:text-[#FA2D48] hover:underline"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      Play all
                    </button>
                  </div>
                  <div className="space-y-1">
                    {group.items.map((rec, idx) => (
                      <div key={rec.id} className="flex items-center gap-2 group">
                        <div className="flex-1 min-w-0">
                          <TrackRow
                            track={rec.track}
                            index={idx}
                            queue={groupTracks}
                            source="library"
                          />
                        </div>
                        <span className="text-[11px] text-zinc-400 tabular-nums shrink-0 hidden sm:inline">
                          {formatPlayedTime(rec.startedAt)}
                        </span>
                        <button
                          type="button"
                          data-focusable="true"
                          onClick={() => void deleteHistoryEntry(rec.id)}
                          aria-label={`Remove ${rec.track.title} from history`}
                          className="p-2 rounded-full text-zinc-400 hover:text-rose-500 hover:bg-rose-500/10 transition shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              );
            })
          )}
        </div>
      )}

      {/* Queue */}
      {librarySection === "queue" && (
        <div className="space-y-4">
          {queue.length === 0 ? (
            <div className="py-12 text-center text-zinc-500">
              <ListMusic className="w-8 h-8 mx-auto mb-2 opacity-40" />
              <p className="text-sm">Your queue is empty.</p>
            </div>
          ) : (
            <>
              <div className="space-y-1">
                {queueSplit.manual.map((t, idx) => (
                  <TrackRow key={`q-${t.id}-${idx}`} track={t} index={idx} queue={queue} source="queue" />
                ))}
              </div>
              {queueSplit.autoplay.length > 0 && (
                <div className="space-y-2 pt-2">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#FA243C] dark:text-[#FA2D48]">
                    <InfinityIcon className="w-4 h-4" />
                    <span>Autoplay</span>
                  </div>
                  <div className="space-y-1">
                    {queueSplit.autoplay.map((t, idx) => (
                      <TrackRow
                        key={`aq-${t.id}-${idx}`}
                        track={t}
                        index={queueSplit.manual.length + idx}
                        queue={queue}
                        source="autoplay"
                      />
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Local */}
      {librarySection === "local" && (
        <div className="space-y-1">
          {localTracks.length === 0 ? (
            <div className="py-12 text-center text-zinc-500">
              <Disc3 className="w-8 h-8 mx-auto mb-2 opacity-40" />
              <p className="text-sm">No local files imported yet.</p>
            </div>
          ) : (
            localTracks.map((t, idx) => (
              <TrackRow key={t.id} track={t} index={idx} queue={localTracks} source="library" />
            ))
          )}
        </div>
      )}
    </div>
  );
};
