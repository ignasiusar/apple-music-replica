import React, { useEffect } from "react";
import {
  Compass,
  Disc3,
  Home,
  Library,
  Moon,
  Music2,
  Radio,
  Search,
  Settings,
  Sun,
} from "lucide-react";
import { APP_NAME } from "../../config/brand";
import { usePlayer } from "../../context/PlayerContext";
import type { NavTab } from "../../types/music";
import { moveSpatialFocus } from "../../utils/tvSpatialNav";

// Fase C-1 exact mobile tab order: Listen Now -> Browse -> Radio -> Library -> Search
const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "home", label: "Listen Now", icon: Home },
  { id: "browse", label: "Browse", icon: Compass },
  { id: "radio", label: "Radio", icon: Radio },
  { id: "library", label: "Library", icon: Library },
  { id: "search", label: "Search", icon: Search },
];

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    activeTab,
    setActiveTab,
    theme,
    toggleTheme,
    palette,
    selectedArtist,
    selectedCollection,
    closeArtist,
    closeCollection,
    isTvMode,
    isNowPlayingOpen,
    setNowPlayingOpen,
    currentTrack,
    togglePlay,
    nextTrack,
    prevTrack,
  } = usePlayer();

  const isFullBleed = Boolean(selectedArtist && !selectedCollection);

  // Fase D-2: Global D-pad spatial navigation + Back + media keys when Web TV mode is active
  useEffect(() => {
    if (!isTvMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement as HTMLElement | null)?.tagName ?? "";
      const isTextInput = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

      if (e.key === "MediaPlayPause") {
        e.preventDefault();
        void togglePlay();
        return;
      }
      if (e.key === "MediaTrackNext") {
        e.preventDefault();
        void nextTrack();
        return;
      }
      if (e.key === "MediaTrackPrevious") {
        e.preventDefault();
        void prevTrack();
        return;
      }

      if (e.key === "Escape" || e.key === "GoBack" || (e.key === "Backspace" && !isTextInput)) {
        if (isNowPlayingOpen) {
          e.preventDefault();
          setNowPlayingOpen(false);
          return;
        }
        if (selectedCollection) {
          e.preventDefault();
          closeCollection();
          return;
        }
        if (selectedArtist) {
          e.preventDefault();
          closeArtist();
          return;
        }
      }

      if (isTextInput) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          moveSpatialFocus("down");
        }
        return;
      }

      if (e.key === "ArrowRight") {
        e.preventDefault();
        moveSpatialFocus("right");
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        moveSpatialFocus("left");
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        moveSpatialFocus("down");
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        moveSpatialFocus("up");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isTvMode,
    isNowPlayingOpen,
    setNowPlayingOpen,
    selectedCollection,
    closeCollection,
    selectedArtist,
    closeArtist,
    togglePlay,
    nextTrack,
    prevTrack,
  ]);

  if (isTvMode) {
    return (
      <div className="dark min-h-screen bg-[#1c1c1e] text-white px-[5%] py-8 overflow-x-hidden">
        {/* Fase D Top Pill Navigation (10-foot TV layout without Apple logo or blur) */}
        <header className="flex flex-wrap items-center justify-between gap-4 pb-7">
          <button
            type="button"
            data-focusable
            onClick={() => setActiveTab("home")}
            className="flex items-center gap-2.5 text-2xl font-bold sf-display rounded-full px-3.5 py-1.5 text-white"
          >
            <Music2 className="w-6 h-6 text-[#FA2D48]" aria-hidden="true" />
            <span>{APP_NAME}</span>
          </button>

          <nav
            aria-label="TV Primary Navigation"
            className="flex flex-wrap items-center gap-1.5 bg-[#2c2c2e] border border-white/10 rounded-full p-1.5"
          >
            {NAV_ITEMS.filter((it) => it.id !== "search").map(({ id, label }) => {
              const active = activeTab === id && !selectedArtist && !selectedCollection && !isNowPlayingOpen;
              return (
                <button
                  key={id}
                  type="button"
                  data-focusable
                  onClick={() => setActiveTab(id)}
                  className={`px-5 py-2 rounded-full text-base font-semibold transition ${
                    active ? "bg-white text-black shadow-sm" : "text-white/80 hover:text-white"
                  }`}
                >
                  {label}
                </button>
              );
            })}
            {currentTrack && (
              <button
                type="button"
                data-focusable
                onClick={() => setNowPlayingOpen(true)}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-full text-base font-semibold text-white/90 hover:text-white transition"
              >
                <Disc3 className="w-4 h-4 text-[#FA2D48]" />
                <span>Now Playing</span>
              </button>
            )}
          </nav>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              data-focusable
              aria-label="Search"
              onClick={() => setActiveTab("search")}
              className={`w-11 h-11 rounded-full flex items-center justify-center transition ${
                activeTab === "search" ? "bg-white text-black" : "bg-[#2c2c2e] text-white/85"
              }`}
            >
              <Search className="w-5 h-5" />
            </button>
            <button
              type="button"
              data-focusable
              aria-label="Settings"
              onClick={() => setActiveTab("settings")}
              className={`w-11 h-11 rounded-full flex items-center justify-center transition ${
                activeTab === "settings" ? "bg-white text-black" : "bg-[#2c2c2e] text-white/85"
              }`}
            >
              <Settings className="w-5 h-5" />
            </button>
          </div>
        </header>

        <main className="min-w-0 w-full pb-12">{children}</main>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen flex bg-white text-zinc-950 dark:bg-[#0b0b0d] dark:text-white transition-colors duration-200 overflow-x-hidden">
      {/* Subtle ambient tint on desktop only (lightweight for mobile GPUs, P2-6) */}
      <div
        aria-hidden="true"
        className="hidden md:block pointer-events-none fixed inset-0 z-0 opacity-30 transition-[background] duration-1000"
        style={{
          background: `radial-gradient(65% 50% at 24% 12%, ${palette[0]}55 0%, transparent 72%), radial-gradient(50% 45% at 88% 18%, ${palette[1]}44 0%, transparent 72%)`,
        }}
      />

      {/* Desktop Glass Sidebar (>= md) */}
      <aside className="hidden md:flex flex-col w-[236px] shrink-0 fixed inset-y-0 left-0 z-20 bg-white/80 dark:bg-black/40 backdrop-blur-2xl saturate-150 border-r border-black/10 dark:border-white/[0.08] px-3 py-5">
        <div className="flex items-center justify-between px-3 mb-6">
          <button
            type="button"
            onClick={() => setActiveTab("home")}
            className="flex items-center gap-2 text-left"
          >
            <Music2 className="w-5 h-5 text-[#FA243C] dark:text-[#FA2D48]" aria-hidden="true" />
            <span className="text-xl font-bold tracking-tight sf-display">{APP_NAME}</span>
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle Light/Dark Mode"
            className="w-8 h-8 rounded-full hover:bg-black/5 dark:hover:bg-white/10 flex items-center justify-center text-zinc-500 dark:text-zinc-400 transition"
          >
            {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        <nav className="space-y-1 flex-1" aria-label="Primary Navigation">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id && !selectedArtist && !selectedCollection;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition ${
                  active
                    ? "bg-black/[0.07] dark:bg-white/[0.12] text-zinc-950 dark:text-white"
                    : "text-zinc-600 dark:text-zinc-300/80 hover:text-zinc-950 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    active ? "text-[#FA243C] dark:text-[#FA2D48]" : "text-[#FA243C] dark:text-[#FA2D48]/90"
                  }`}
                />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="pt-3 border-t border-black/5 dark:border-white/[0.08]">
          <button
            type="button"
            onClick={() => setActiveTab("settings")}
            className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition ${
              activeTab === "settings" && !selectedArtist && !selectedCollection
                ? "bg-black/[0.07] dark:bg-white/[0.12] text-zinc-950 dark:text-white"
                : "text-zinc-600 dark:text-zinc-300/80 hover:text-zinc-950 dark:hover:text-white hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
            }`}
          >
            <Settings className="w-4 h-4 shrink-0 text-[#FA243C] dark:text-[#FA2D48]/90" />
            <span>Settings</span>
          </button>
        </div>
      </aside>

      {/* Main Content Region */}
      <main className="relative z-10 flex-1 md:ml-[236px] min-w-0 w-full overflow-x-clip pb-36 md:pb-28">
        <div className={isFullBleed ? "w-full" : "max-w-6xl mx-auto px-4 sm:px-8 pt-5 md:pt-7"}>
          {children}
        </div>
      </main>

      {/* Fase C-1 iPhone Bottom Tab Bar (< md) */}
      <nav
        aria-label="Mobile Tab Bar"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-white/90 dark:bg-zinc-950/90 backdrop-blur-xl border-t border-black/10 dark:border-white/10 px-1 pb-[max(0.45rem,env(safe-area-inset-bottom))] pt-1.5 flex items-center justify-around"
      >
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id && !selectedArtist && !selectedCollection;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`flex flex-col items-center gap-0.5 px-2.5 py-0.5 rounded-xl transition ${
                active ? "text-[#FA243C] dark:text-[#FA2D48]" : "text-zinc-500 dark:text-zinc-400"
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-medium whitespace-nowrap">{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
