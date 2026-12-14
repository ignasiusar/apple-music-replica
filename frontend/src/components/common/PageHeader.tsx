import React from "react";
import { User } from "lucide-react";
import { usePlayer } from "../../context/PlayerContext";

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  rightSlot?: React.ReactNode;
}

/**
 * Large iOS-style page header with profile/Settings trigger on mobile (Fase C-1/C-2)
 * and crisp 10-foot sizing in Web TV mode (Fase D).
 */
export const PageHeader: React.FC<PageHeaderProps> = ({ title, subtitle, rightSlot }) => {
  const { setActiveTab, activeTab, isTvMode } = usePlayer();

  return (
    <div className="flex items-center justify-between gap-4 pb-3 border-b border-black/10 dark:border-white/10">
      <div className="min-w-0">
        <h1
          className={`font-bold sf-display tracking-tight truncate ${
            isTvMode ? "text-4xl" : "text-[32px] sm:text-4xl leading-tight"
          }`}
        >
          {title}
        </h1>
        {subtitle && (
          <p
            className={`mt-1 text-zinc-500 dark:text-zinc-400 ${
              isTvMode ? "text-lg text-white/70" : "text-sm"
            }`}
          >
            {subtitle}
          </p>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {rightSlot}
        {!isTvMode && activeTab !== "settings" && (
          <button
            type="button"
            onClick={() => setActiveTab("settings")}
            aria-label="Open Settings"
            className="md:hidden w-9 h-9 rounded-full bg-gradient-to-br from-[#FA243C] to-rose-600 text-white flex items-center justify-center shadow-sm active:scale-95 transition"
          >
            <User className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
};
