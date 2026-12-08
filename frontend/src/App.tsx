import React from "react";
import { AnimatePresence } from "framer-motion";
import { PlayerProvider, usePlayer } from "./context/PlayerContext";
import { AppShell } from "./components/layout/AppShell";
import { MiniPlayer } from "./components/player/MiniPlayer";
import { NowPlayingModal } from "./components/player/NowPlayingModal";
import { HomeView } from "./pages/HomeView";
import { BrowseView } from "./pages/BrowseView";
import { RadioView } from "./pages/RadioView";
import { LibraryView } from "./pages/LibraryView";
import { SearchView } from "./pages/SearchView";
import { SettingsView } from "./pages/SettingsView";
import { CollectionDetailView } from "./pages/CollectionDetailView";
import { ArtistDetailView } from "./pages/ArtistDetailView";

const MainContent: React.FC = () => {
  const {
    activeTab,
    selectedCollection,
    closeCollection,
    selectedArtist,
    closeArtist,
  } = usePlayer();

  return (
    <>
      <AppShell>
        {selectedCollection ? (
          <CollectionDetailView
            collection={selectedCollection}
            onBack={closeCollection}
          />
        ) : selectedArtist ? (
          <ArtistDetailView
            artist={selectedArtist}
            onBack={closeArtist}
          />
        ) : (
          <>
            {activeTab === "home" && <HomeView />}
            {activeTab === "browse" && <BrowseView />}
            {activeTab === "radio" && <RadioView />}
            {activeTab === "library" && <LibraryView />}
            {activeTab === "search" && <SearchView />}
            {activeTab === "settings" && <SettingsView />}
          </>
        )}
      </AppShell>
      <AnimatePresence>
        <MiniPlayer />
      </AnimatePresence>
      <NowPlayingModal />
    </>
  );
};

export function App() {
  return (
    <PlayerProvider>
      <MainContent />
    </PlayerProvider>
  );
}

export default App;
