export type UiModePreference = "auto" | "mobile" | "tv";

const UI_MODE_STORAGE_KEY = "appmus_ui_mode";

export function getSavedUiMode(): UiModePreference {
  if (typeof window === "undefined") return "auto";
  try {
    const val = window.localStorage.getItem(UI_MODE_STORAGE_KEY);
    if (val === "tv" || val === "mobile" || val === "auto") return val;
  } catch {
    // Ignore storage error
  }
  return "auto";
}

export function saveUiMode(mode: UiModePreference): void {
  if (typeof window === "undefined") return;
  try {
    if (mode === "auto") {
      window.localStorage.removeItem(UI_MODE_STORAGE_KEY);
    } else {
      window.localStorage.setItem(UI_MODE_STORAGE_KEY, mode);
    }
  } catch {
    // Ignore storage error
  }
}

export function detectTvMode(pref?: UiModePreference): boolean {
  if (typeof window === "undefined") return false;
  const q = new URLSearchParams(window.location.search).get("ui");
  if (q === "tv") return true;
  if (q === "mobile") return false;

  const chosen = pref ?? getSavedUiMode();
  if (chosen === "tv") return true;
  if (chosen === "mobile") return false;

  const ua = navigator.userAgent || "";
  const looksTv = /(Android.*(TV|AFT|BRAVIA|SHIELD))|SmartTV|Tizen|Web0S/i.test(ua);
  const bigAndNoHover =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(min-width: 1200px)").matches &&
    window.matchMedia("(hover: none)").matches;
  return looksTv || bigAndNoHover;
}

export function isAppleTouchDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    /iPad|iPhone|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

export function supportsOpusPlayback(): boolean {
  if (typeof document === "undefined") return true;
  if (isAppleTouchDevice()) {
    // P1-2: Safari/iOS WebAudio + HTMLAudio handle AAC (itag 140) most reliably
    return false;
  }
  const el = document.createElement("audio");
  return el.canPlayType('audio/webm; codecs="opus"') !== "";
}
