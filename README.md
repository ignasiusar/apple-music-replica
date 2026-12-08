# Apple Music Replica (Web / PWA)

High-performance Apple Music replica built with **Vite + React + TypeScript + Tailwind CSS + Framer Motion** and a **FastAPI** backend (`iTunes Search`, `YouTube Music / ytmusicapi`, `yt-dlp`, `LRCLIB`).

## Features
- **Apple Music Web Shell:** Responsive desktop sidebar (` Music`), mobile bottom tab bar, floating player pill, dedicated Settings page, and Light/Dark themes.
- **256x256 GPU Lava Lamp Shader:** Album-palette color extraction (`1.2s` crossfade), WebGL fluid flow + beat-reactive FFT pulse + anti-banding dithering.
- **Interactive Synced Lyrics:** Multi-source (`YouTube Music` + `LRCLIB` cleanup), active-line pop-up & word highlight, blurred inactive lines, manual scroll override (`Resume / Sync`), tap-to-seek, and quick sync offset (`-0.5s` / `+0.5s`).
- **Full-Length Audio & Audiophile DSP:** `yt-dlp` `Topic`/`Official Audio` resolution with 3 adaptive quality tiers (`Auto` fallback on weak signal), dual-deck gapless/crossfade (`0–12s`), 10-Band Parametric EQ, Clarity Enhancer (`>12kHz`), and Spatial Headstage.
- **Unified Search & Personalized Home:** Combined iTunes + YouTube Music search (Artists, Albums, Songs), Apple-style Artist Profiles, search history with delete, and local Taste Profile recommendations.

## Local Development
```powershell
.\start-dev.ps1
```
- Frontend: `http://localhost:5173`
- Backend API: `http://127.0.0.1:8000`

## Free Deployment (Docker: Hugging Face Spaces / Render / Koyeb)
The included `Dockerfile` builds the frontend, bundles Node.js for `yt-dlp` JS challenges, and serves both static SPA assets and `/api/*` from a single FastAPI container on port `8080` (`$PORT`). A ready-to-use `fly.toml` (`internal_port = 8080`, `1gb` RAM) is also included for Fly.io.

### Optional Cloud Cookies Secret (for datacenter IPs)
If YouTube triggers bot verification on a cloud host, export a Netscape `cookies.txt` from a **secondary/throwaway** YouTube session, encode it to Base64, and add it as a hosting **Secret / Environment Variable**:
- `YTDLP_COOKIES_B64=<base64-encoded-cookies.txt>` (never commit `cookies.txt` to Git)
- Or mount a secret file and set `YTDLP_COOKIES_FILE=/path/to/cookies.txt`
