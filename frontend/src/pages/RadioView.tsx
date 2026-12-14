import React, { useState } from "react";
import { motion } from "framer-motion";
import { Radio, Sparkles } from "lucide-react";
import { usePlayer } from "../context/PlayerContext";
import { getTopArtists } from "../engine/tasteEngine";
import { RADIO_STATIONS, fetchRecommendations, searchSongs } from "../services/api";
import { PageHeader } from "../components/common/PageHeader";

export const RadioView: React.FC = () => {
  const { playTrack, isPlaying, tasteProfile, recentlyPlayed, isTvMode } = usePlayer();
  const [activeStationId, setActiveStationId] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);

  const topArtists = getTopArtists(tasteProfile, 3);

  const handleTuneIn = async (station: (typeof RADIO_STATIONS)[number]) => {
    setLoadingId(station.id);
    setActiveStationId(station.id);
    try {
      const tracks = await searchSongs(station.query, 15);
      if (tracks.length > 0) {
        await playTrack(tracks[0], tracks, false, 0, "radio");
      }
    } finally {
      setLoadingId(null);
    }
  };

  const handlePersonalRadio = async () => {
    setLoadingId("personal");
    setActiveStationId("personal");
    try {
      const excludeIds = recentlyPlayed.slice(0, 20).map((t) => t.id);
      const rec = await fetchRecommendations(
        topArtists.map((a) => a.name),
        topArtists[0]?.artistId,
        [],
        undefined,
        excludeIds,
      );
      if (rec.tracks.length > 0) {
        await playTrack(rec.tracks[0], rec.tracks, false, 0, "radio");
      }
    } finally {
      setLoadingId(null);
    }
  };

  return (
    <div className="space-y-8">
      <PageHeader
        title="Radio"
        subtitle="Stasiun pribadi berbasis selera & siaran musik nonstop."
      />

      {/* Personal Radio Card (Fase B + C/D) */}
      <button
        type="button"
        data-focusable
        onClick={() => void handlePersonalRadio()}
        className="w-full relative overflow-hidden rounded-2xl p-6 text-left bg-gradient-to-r from-[#FA243C] via-rose-600 to-amber-500 text-white shadow-xl hover:scale-[1.005] active:scale-[0.995] transition"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-black/25 text-[11px] font-bold uppercase tracking-wider">
              <Sparkles className="w-3.5 h-3.5" />
              <span>For You · Auto-Curated</span>
            </span>
            <h2 className={`font-bold sf-display mt-2.5 ${isTvMode ? "text-3xl" : "text-2xl"}`}>
              {topArtists[0] ? `${topArtists[0].name} & Your Mix` : "My Personal Station"}
            </h2>
            <p className="text-sm text-white/85 mt-1">
              {loadingId === "personal"
                ? "Menyiapkan stasiun..."
                : "Kontinu sesuai genre & riwayat dengar terakhirmu"}
            </p>
          </div>
          <span className="text-xs font-semibold px-3 py-1 rounded-full bg-white text-black">
            {activeStationId === "personal" ? "On Air" : "Play"}
          </span>
        </div>
      </button>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {RADIO_STATIONS.map((station) => {
          const isActive = activeStationId === station.id;
          return (
            <button
              key={station.id}
              type="button"
              data-focusable
              onClick={() => void handleTuneIn(station)}
              className={`relative overflow-hidden rounded-2xl p-6 text-left bg-gradient-to-br ${station.accent} text-white shadow-xl hover:scale-[1.01] active:scale-[0.99] transition`}
            >
              <div className="flex items-start justify-between gap-4">
                <div>
                  <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-black/25 text-[11px] font-bold uppercase tracking-wider text-white/95">
                    <Radio className="w-3.5 h-3.5" />
                    {station.tagline}
                  </span>
                  <h2 className={`font-bold sf-display mt-2.5 ${isTvMode ? "text-3xl" : "text-2xl"}`}>
                    {station.name}
                  </h2>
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
