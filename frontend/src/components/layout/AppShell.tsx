import React from "react";
import { Compass, Home, Library, Radio, Search, Settings, Sun, Moon } from "lucide-react";
import { usePlayer } from "../../context/PlayerContext";
import type { NavTab } from "../../types/music";

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "search", label: "Search", icon: Search },
  { id: "home", label: "Home", icon: Home },
  { id: "browse", label: "Browse", icon: Compass },
  { id: "radio", label: "Radio", icon: Radio },
  { id: "library", label: "Library", icon: Library },
];

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { activeTab, setActiveTab, theme, toggleTheme, palette, selectedArtist, selectedCollection } =
    usePlayer();

  const isFullBleed = Boolean(selectedArtist && !selectedCollection);

  return (
    <div className="relative min-h-screen flex bg-white text-zinc-950 dark:bg-[#0b0b0d] dark:text-white transition-colors duration-200 overflow-x-hidden">
      {/* Ambient album-tinted atmospheric wash behind translucent sidebar */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 opacity-35 dark:opacity-30 transition-[background] duration-1000"
        style={{
          background: `radial-gradient(65% 50% at 24% 12%, ${palette[0]}55 0%, transparent 72%), radial-gradient(50% 45% at 88% 18%, ${palette[1]}44 0%, transparent 72%)`,
        }}
      />

      {/* Apple Music Web Glass Sidebar (>= md) */}
      <aside className="hidden md:flex flex-col w-[236px] shrink-0 fixed inset-y-0 left-0 z-20 bg-white/75 dark:bg-black/35 backdrop-blur-2xl saturate-150 border-r border-black/10 dark:border-white/[0.08] px-3 py-5">
        <div className="flex items-center justify-between px-3 mb-6">
          <button
            type="button"
            onClick={() => setActiveTab("home")}
            className="flex items-center gap-1.5 text-left focus:outline-none"
          >
            <span className="text-xl font-bold tracking-tight sf-display flex items-center gap-1">
              <span className="text-[20px] leading-none"></span>
              <span>Music</span>
            </span>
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
      <main className="relative z-10 flex-1 md:ml-[236px] min-w-0 w-full overflow-x-clip pb-40 md:pb-28">
        <header className="md:hidden sticky top-0 z-20 apple-glass border-b border-black/5 dark:border-white/10 px-4 py-3 flex items-center justify-between">
          <button
            type="button"
            onClick={() => setActiveTab("home")}
            className="font-bold sf-display text-base flex items-center gap-1"
          >
            <span></span>
            <span>Music</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab("settings")}
              aria-label="Open Settings"
              className={`w-8 h-8 rounded-full flex items-center justify-center transition ${
                activeTab === "settings"
                  ? "bg-[#FA243C] text-white"
                  : "bg-black/5 dark:bg-white/10"
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle Light/Dark Mode"
              className="w-8 h-8 rounded-full bg-black/5 dark:bg-white/10 flex items-center justify-center"
            >
              {theme === "dark" ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <div className={isFullBleed ? "w-full" : "max-w-6xl mx-auto px-4 sm:px-8 pt-6"}>
          {children}
        </div>
      </main>

      {/* Mobile Bottom Tab Bar (< md) */}
      <nav
        aria-label="Mobile Tab Bar"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 apple-glass border-t border-black/10 dark:border-white/10 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5 flex items-center justify-around"
      >
        {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className={`flex flex-col items-center gap-0.5 px-3 py-1 rounded-xl transition ${
                active ? "text-[#FA243C] dark:text-[#FA2D48]" : "text-zinc-500 dark:text-zinc-400"
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-medium">{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
