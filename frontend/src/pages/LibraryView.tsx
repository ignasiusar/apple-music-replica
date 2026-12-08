import React, { useRef, useState } from "react";
import { Disc3, Heart, UploadCloud } from "lucide-react";
import { usePlayer } from "../context/PlayerContext";
import { TrackRow } from "../components/common/TrackCard";
import type { LibrarySection } from "../types/music";

const SECTIONS: Array<{ id: LibrarySection; label: string }> = [
  { id: "songs", label: "Songs" },
  { id: "playlists", label: "Favorites" },
  { id: "albums", label: "Albums" },
  { id: "artists", label: "Artists" },
  { id: "local", label: "Local FLAC/MP3" },
];

export const LibraryView: React.FC = () => {
  const { queue, favorites, localTracks, addLocalFiles } = usePlayer();
  const [section, setSection] = useState<LibrarySection>("songs");
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const combinedSongs = [...localTracks, ...queue];

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files?.length) {
      addLocalFiles(e.dataTransfer.files);
      setSection("local");
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl sm:text-4xl font-bold sf-display">Library</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
            Favorites, queued catalog tracks, and local lossless audio files.
          </p>
        </div>

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#FA243C] dark:bg-[#FA2D48] text-white text-sm font-semibold shadow-md hover:opacity-90 transition"
        >
          <UploadCloud className="w-4 h-4" />
          Import Local Audio
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*,.flac,.alac,.wav,.m4a,.mp3"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) {
              addLocalFiles(e.target.files);
              setSection("local");
            }
          }}
        />
      </div>

      {/* Section Filter Pills */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            onClick={() => setSection(s.id)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition ${
              section === s.id
                ? "bg-zinc-900 text-white dark:bg-white dark:text-black"
                : "bg-zinc-100 text-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* Local Lossless Dropzone */}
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

      {/* Content */}
      {section === "playlists" && (
        <div className="space-y-1">
          {favorites.length === 0 ? (
            <div className="py-12 text-center text-zinc-500">
              <Heart className="w-8 h-8 mx-auto mb-2 opacity-40" />
              <p className="text-sm">Tap the heart inside Now Playing to save favorites here.</p>
            </div>
          ) : (
            favorites.map((t, idx) => <TrackRow key={t.id} track={t} index={idx} queue={favorites} />)
          )}
        </div>
      )}

      {section === "local" && (
        <div className="space-y-1">
          {localTracks.length === 0 ? (
            <div className="py-12 text-center text-zinc-500">
              <Disc3 className="w-8 h-8 mx-auto mb-2 opacity-40" />
              <p className="text-sm">No local files imported yet.</p>
            </div>
          ) : (
            localTracks.map((t, idx) => (
              <TrackRow key={t.id} track={t} index={idx} queue={localTracks} />
            ))
          )}
        </div>
      )}

      {(section === "songs" || section === "albums" || section === "artists") && (
        <div className="space-y-1">
          {combinedSongs.map((t, idx) => (
            <TrackRow key={`${section}-${t.id}`} track={t} index={idx} queue={combinedSongs} />
          ))}
        </div>
      )}
    </div>
  );
};
