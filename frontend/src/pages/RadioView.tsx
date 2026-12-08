import React, { useState } from "react";
import { motion } from "framer-motion";
import { Radio } from "lucide-react";
import { usePlayer } from "../context/PlayerContext";
import { RADIO_STATIONS, searchSongs } from "../services/api";

export const RadioView: React.FC = () => {
  const { playTrack, isPlaying } = usePlayer();
  const [activeStationId, setActiveStationId] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);

  const handleTuneIn = async (station: (typeof RADIO_STATIONS)[number]) => {
    setLoadingId(station.id);
    setActiveStationId(station.id);
    try {
      const tracks = await searchSongs(station.query, 12);
      if (tracks.length > 0) {
        await playTrack(tracks[0], tracks);
      }
    } finally {
      setLoadingId(null);
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl sm:text-4xl font-bold sf-display">Radio</h1>
        <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1">
          Live broadcast stations with real-time animated equalizers.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {RADIO_STATIONS.map((station) => {
          const isActive = activeStationId === station.id;
          return (
            <button
              key={station.id}
              type="button"
              onClick={() => void handleTuneIn(station)}
              className={`relative overflow-hidden rounded-2xl p-6 text-left bg-gradient-to-br ${station.accent} text-white shadow-xl hover:scale-[1.01] active:scale-[0.99] transition`}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-white/85">
                    <Radio className="w-3.5 h-3.5" />
                    {station.tagline}
                  </span>
                  <h2 className="text-2xl font-bold sf-display mt-2">{station.name}</h2>
                  <p className="text-sm text-white/85 mt-1">{station.subtitle}</p>
                </div>

                {/* Animated Equalizer Bars */}
                <div className="flex items-end gap-1 h-8 px-2 py-1 rounded-lg bg-black/20">
                  {[0, 1, 2, 3].map((bar) => (
                    <motion.span
                      key={bar}
                      animate={
                        isActive && isPlaying
                          ? { height: ["28%", "92%", "42%", "85%"] }
                          : { height: "35%" }
                      }
                      transition={
                        isActive && isPlaying
                          ? {
                              duration: 0.75 + bar * 0.14,
                              repeat: Infinity,
                              repeatType: "reverse",
                              ease: "easeInOut",
                            }
                          : { duration: 0.2 }
                      }
                      className="w-1 bg-white rounded-full"
                    />
                  ))}
                </div>
              </div>

              <p className="mt-6 text-xs font-semibold text-white/90">
                {loadingId === station.id
                  ? "Tuning in..."
                  : isActive
                    ? "On Air Now"
                    : "Tap to Listen Live"}
              </p>
            </button>
          );
        })}
      </div>
    </div>
  );
};
