import { EQ_FREQUENCIES } from "./dspPresets";
import type { AudioMetrics, DspSettings } from "../types/music";

type TimeListener = (currentTime: number, duration: number) => void;
type EndListener = () => void;
type StallListener = () => void;
type BufferingListener = (buffering: boolean) => void;

const STALL_TIMEOUT_MS = 2600;
// Tiny 0.1s silent WAV data URI for unlocking iOS Safari audio decks on first user touch (P1-3)
const SILENT_WAV_DATA_URI =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

/**
 * Phase 3 Audiophile Web Audio DSP Engine:
 * Dual <audio> decks (gapless + configurable 0-12s crossfade) ->
 * Pre-amp -> 10-Band Parametric EQ -> 12kHz Clarity Shelf ->
 * Spatial Audio Crossfeed/Convolver -> Soft-Knee Limiter -> AnalyserNode (fftSize=256) -> destination.
 */
class AudioEngine {
  private deckA: HTMLAudioElement | null = null;
  private deckB: HTMLAudioElement | null = null;
  private activeDeckKey: "A" | "B" = "A";

  private ctx: AudioContext | null = null;
  private sourceA: MediaElementAudioSourceNode | null = null;
  private sourceB: MediaElementAudioSourceNode | null = null;
  private deckGainA: GainNode | null = null;
  private deckGainB: GainNode | null = null;

  private preampGain: GainNode | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private clarityShelf: BiquadFilterNode | null = null;
  private spatialDryGain: GainNode | null = null;
  private spatialWetGain: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private analyser: AnalyserNode | null = null;
  private masterGain: GainNode | null = null;

  private freqBins: Uint8Array<ArrayBuffer> | null = null;
  private isPlayingState = false;
  private volumeValue = 0.85;
  private stallTimer: number | null = null;

  private timeListeners = new Set<TimeListener>();
  private endListeners = new Set<EndListener>();
  private stallListeners = new Set<StallListener>();
  private bufferingListeners = new Set<BufferingListener>();
  private decksUnlocked = false;

  private dspState: DspSettings = {
    preset: "Flat",
    bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    clarityEnabled: true,
    spatialEnabled: false,
    crossfadeSeconds: 0,
    qualityMode: "auto",
  };

  private createDeck(key: "A" | "B"): HTMLAudioElement {
    const el = new Audio();
    el.crossOrigin = "anonymous";
    el.preload = "auto";
    el.volume = 1; // Master volume is controlled via Web Audio masterGain (fallback sets el.volume)

    el.addEventListener("timeupdate", () => {
      if (this.activeDeckKey !== key) return;
      const dur = Number.isFinite(el.duration) ? el.duration : 0;
      this.timeListeners.forEach((cb) => cb(el.currentTime, dur));
    });
    el.addEventListener("loadedmetadata", () => {
      if (this.activeDeckKey !== key) return;
      const dur = Number.isFinite(el.duration) ? el.duration : 0;
      this.timeListeners.forEach((cb) => cb(el.currentTime, dur));
    });
    el.addEventListener("playing", () => {
      if (this.activeDeckKey !== key) return;
      this.clearStallTimer();
      this.isPlayingState = true;
      this.bufferingListeners.forEach((cb) => cb(false));
    });
    el.addEventListener("canplay", () => {
      if (this.activeDeckKey !== key) return;
      this.clearStallTimer();
      this.bufferingListeners.forEach((cb) => cb(false));
    });
    el.addEventListener("waiting", () => {
      if (this.activeDeckKey !== key || !this.isPlayingState) return;
      this.bufferingListeners.forEach((cb) => cb(true));
      this.armStallTimer();
    });
    el.addEventListener("stalled", () => {
      if (this.activeDeckKey !== key || !this.isPlayingState) return;
      this.bufferingListeners.forEach((cb) => cb(true));
      this.armStallTimer();
    });
    el.addEventListener("ended", () => {
      if (this.activeDeckKey !== key) return;
      this.clearStallTimer();
      this.isPlayingState = false;
      this.bufferingListeners.forEach((cb) => cb(false));
      this.endListeners.forEach((cb) => cb());
    });
    el.addEventListener("pause", () => {
      if (this.activeDeckKey !== key) return;
      this.clearStallTimer();
      this.bufferingListeners.forEach((cb) => cb(false));
    });

    return el;
  }

  private armStallTimer(): void {
    if (this.stallTimer !== null) return;
    this.stallTimer = window.setTimeout(() => {
      this.stallTimer = null;
      if (this.isPlayingState) {
        this.stallListeners.forEach((cb) => cb());
      }
    }, STALL_TIMEOUT_MS);
  }

  private clearStallTimer(): void {
    if (this.stallTimer !== null) {
      window.clearTimeout(this.stallTimer);
      this.stallTimer = null;
    }
  }

  private ensureDecks(): { active: HTMLAudioElement; standby: HTMLAudioElement } {
    if (!this.deckA) this.deckA = this.createDeck("A");
    if (!this.deckB) this.deckB = this.createDeck("B");
    return this.activeDeckKey === "A"
      ? { active: this.deckA, standby: this.deckB }
      : { active: this.deckB, standby: this.deckA };
  }

  private createSpatialImpulse(ctx: AudioContext): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * 0.32);
    const buffer = ctx.createBuffer(2, length, sampleRate);
    for (let ch = 0; ch < 2; ch += 1) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i += 1) {
        const decay = Math.pow(1 - i / length, 2.8);
        // Subtle stereo decorrelation between L/R for airy Apple Spatial feel
        const noise = Math.random() * 2 - 1;
        data[i] = noise * decay * (ch === 0 ? 0.38 : 0.34);
      }
    }
    return buffer;
  }

  private ensureWebAudioGraph(): void {
    if (typeof window === "undefined") return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ensureDecks();
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }

    if (!this.preampGain && this.deckA && this.deckB) {
      try {
        this.sourceA = this.ctx.createMediaElementSource(this.deckA);
        this.sourceB = this.ctx.createMediaElementSource(this.deckB);

        this.deckGainA = this.ctx.createGain();
        this.deckGainB = this.ctx.createGain();
        this.deckGainA.gain.value = this.activeDeckKey === "A" ? 1 : 0;
        this.deckGainB.gain.value = this.activeDeckKey === "B" ? 1 : 0;

        this.preampGain = this.ctx.createGain();
        this.preampGain.gain.value = 0.92;

        // 10-Band Parametric Equalizer
        this.eqFilters = EQ_FREQUENCIES.map((freq, idx) => {
          const filter = this.ctx!.createBiquadFilter();
          filter.type = "peaking";
          filter.frequency.value = freq;
          filter.Q.value = 1.4;
          filter.gain.value = this.dspState.bands[idx] ?? 0;
          return filter;
        });

        // 12kHz Harmonic Clarity Shelf
        this.clarityShelf = this.ctx.createBiquadFilter();
        this.clarityShelf.type = "highshelf";
        this.clarityShelf.frequency.value = 12000;
        this.clarityShelf.gain.value = this.dspState.clarityEnabled ? 2.4 : 0;

        // Spatial Crossfeed / Binaural Room Headstage
        this.spatialDryGain = this.ctx.createGain();
        this.spatialWetGain = this.ctx.createGain();
        this.convolver = this.ctx.createConvolver();
        this.convolver.buffer = this.createSpatialImpulse(this.ctx);
        this.spatialDryGain.gain.value = this.dspState.spatialEnabled ? 0.85 : 1;
        this.spatialWetGain.gain.value = this.dspState.spatialEnabled ? 0.34 : 0;

        // Soft-Knee Limiter preventing clipping
        this.limiter = this.ctx.createDynamicsCompressor();
        this.limiter.threshold.value = -1.5;
        this.limiter.knee.value = 12;
        this.limiter.ratio.value = 8;
        this.limiter.attack.value = 0.003;
        this.limiter.release.value = 0.15;

        // Post-EQ AnalyserNode feeding Lava Lamp shader
        this.analyser = this.ctx.createAnalyser();
        this.analyser.fftSize = 256;
        this.analyser.smoothingTimeConstant = 0.82;

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.volumeValue;

        // Wire graph
        this.sourceA.connect(this.deckGainA);
        this.sourceB.connect(this.deckGainB);
        this.deckGainA.connect(this.preampGain);
        this.deckGainB.connect(this.preampGain);

        let chainNode: AudioNode = this.preampGain;
        for (const eq of this.eqFilters) {
          chainNode.connect(eq);
          chainNode = eq;
        }
        chainNode.connect(this.clarityShelf);

        // Parallel dry + spatial convolver -> limiter
        this.clarityShelf.connect(this.spatialDryGain);
        this.clarityShelf.connect(this.convolver);
        this.convolver.connect(this.spatialWetGain);

        this.spatialDryGain.connect(this.limiter);
        this.spatialWetGain.connect(this.limiter);

        this.limiter.connect(this.analyser);
        this.analyser.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);

        this.freqBins = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));
      } catch {
        // Fallback: native HTMLAudio playback continues without DSP graph
      }
    }
  }

  applyDspSettings(settings: DspSettings): void {
    this.dspState = settings;
    const now = this.ctx?.currentTime ?? 0;

    if (this.eqFilters.length === 10) {
      this.eqFilters.forEach((filter, idx) => {
        const gain = settings.bands[idx] ?? 0;
        filter.gain.setTargetAtTime(gain, now, 0.03);
      });
    }
    if (this.clarityShelf) {
      this.clarityShelf.gain.setTargetAtTime(settings.clarityEnabled ? 2.4 : 0, now, 0.04);
    }
    if (this.spatialDryGain && this.spatialWetGain) {
      this.spatialDryGain.gain.setTargetAtTime(settings.spatialEnabled ? 0.85 : 1, now, 0.05);
      this.spatialWetGain.gain.setTargetAtTime(settings.spatialEnabled ? 0.34 : 0, now, 0.05);
    }
  }

  /**
   * Synchronously unlock both decks + WebAudio on first user gesture so iOS allows standby swaps (P1-3).
   */
  unlockDecks(): void {
    if (this.decksUnlocked) return;
    this.decksUnlocked = true;
    const { active, standby } = this.ensureDecks();
    this.ensureWebAudioGraph();
    if (this.ctx?.state === "suspended") {
      void this.ctx.resume().catch(() => {});
    }
    [active, standby].forEach((deck) => {
      if (deck.src) return;
      try {
        const prevMuted = deck.muted;
        deck.muted = true;
        deck.src = SILENT_WAV_DATA_URI;
        const p = deck.play();
        if (p && typeof p.then === "function") {
          void p
            .then(() => {
              deck.pause();
              deck.muted = prevMuted;
            })
            .catch(() => {
              deck.muted = prevMuted;
            });
        } else {
          deck.muted = prevMuted;
        }
      } catch {
        // Ignore browser gesture unlock errors
      }
    });
  }

  private abs(url: string): string {
    try {
      return typeof window !== "undefined" ? new URL(url, window.location.href).href : url;
    } catch {
      return url;
    }
  }

  /**
   * Warm standby deck with upcoming track audio bytes so skipping feels instant.
   */
  preload(url: string): void {
    const conn = typeof navigator !== "undefined"
      ? (navigator as unknown as { connection?: { saveData?: boolean } }).connection
      : undefined;
    if (conn?.saveData) return;

    const { standby } = this.ensureDecks();
    const target = this.abs(url);
    if (standby.src === target) return;
    standby.src = url;
    standby.load();
  }

  async loadAndPlay(url: string, options?: { crossfadeSeconds?: number; startAt?: number }): Promise<void> {
    const { active, standby } = this.ensureDecks();
    this.ensureWebAudioGraph();
    this.clearStallTimer();

    const targetAbs = this.abs(url);
    const fadeSec = Math.max(0, Math.min(12, options?.crossfadeSeconds ?? 0));
    const shouldCrossfade = fadeSec > 0 && this.isPlayingState && Boolean(active.src);

    if (shouldCrossfade && this.ctx && this.deckGainA && this.deckGainB) {
      const incomingGain = this.activeDeckKey === "A" ? this.deckGainB : this.deckGainA;
      const outgoingGain = this.activeDeckKey === "A" ? this.deckGainA : this.deckGainB;
      const outgoingEl = active;
      const now = this.ctx.currentTime;

      if (standby.src !== targetAbs) {
        standby.src = url;
        standby.load();
      }
      if (options?.startAt && options.startAt > 0) {
        standby.currentTime = options.startAt;
      }

      incomingGain.gain.cancelScheduledValues(now);
      incomingGain.gain.setValueAtTime(0.001, now);
      incomingGain.gain.linearRampToValueAtTime(1, now + fadeSec);

      outgoingGain.gain.cancelScheduledValues(now);
      outgoingGain.gain.setValueAtTime(outgoingGain.gain.value || 1, now);
      outgoingGain.gain.linearRampToValueAtTime(0.001, now + fadeSec);

      this.activeDeckKey = this.activeDeckKey === "A" ? "B" : "A";
      await standby.play();
      this.isPlayingState = true;

      window.setTimeout(() => {
        if (this.activeDeckKey === "A" && outgoingEl === this.deckB) outgoingEl.pause();
        if (this.activeDeckKey === "B" && outgoingEl === this.deckA) outgoingEl.pause();
      }, fadeSec * 1000 + 120);
      return;
    }

    // Fast instant deck swap if standby already buffered this exact upcoming URL
    if (standby.src === targetAbs && standby.readyState >= 2) {
      active.pause();
      this.activeDeckKey = this.activeDeckKey === "A" ? "B" : "A";
      if (this.ctx && this.deckGainA && this.deckGainB) {
        const nextActiveGain = this.activeDeckKey === "A" ? this.deckGainA : this.deckGainB;
        const nextStandbyGain = this.activeDeckKey === "A" ? this.deckGainB : this.deckGainA;
        nextActiveGain.gain.setValueAtTime(1, this.ctx.currentTime);
        nextStandbyGain.gain.setValueAtTime(0, this.ctx.currentTime);
      }
      if (options?.startAt && options.startAt > 0) {
        standby.currentTime = options.startAt;
      } else {
        standby.currentTime = 0;
      }
      await standby.play();
      this.isPlayingState = true;
      return;
    }

    // Standard gapless swap on active deck
    standby.pause();
    if (this.ctx && this.deckGainA && this.deckGainB) {
      const activeGain = this.activeDeckKey === "A" ? this.deckGainA : this.deckGainB;
      const standbyGain = this.activeDeckKey === "A" ? this.deckGainB : this.deckGainA;
      activeGain.gain.setValueAtTime(1, this.ctx.currentTime);
      standbyGain.gain.setValueAtTime(0, this.ctx.currentTime);
    }

    if (active.src !== targetAbs) {
      active.src = url;
      active.load();
    }
    if (options?.startAt && options.startAt > 0) {
      const targetStart = options.startAt;
      if (active.readyState < 1) {
        await new Promise<void>((resolve) => {
          const onMeta = () => {
            active.removeEventListener("loadedmetadata", onMeta);
            resolve();
          };
          active.addEventListener("loadedmetadata", onMeta);
        });
      }
      active.currentTime = targetStart;
    }
    await active.play();
    this.isPlayingState = true;
  }

  /**
   * Seamless bitrate fallback at exact timestamp when weak signal stalls playback.
   */
  async hotSwapTier(url: string): Promise<void> {
    const { active } = this.ensureDecks();
    const resumeAt = active.currentTime || 0;
    const wasPlaying = this.isPlayingState;
    this.clearStallTimer();

    active.src = url;
    active.load();
    await new Promise<void>((resolve) => {
      const onLoaded = () => {
        active.removeEventListener("loadedmetadata", onLoaded);
        resolve();
      };
      active.addEventListener("loadedmetadata", onLoaded);
    });
    if (resumeAt > 0.2) {
      active.currentTime = resumeAt;
    }
    if (wasPlaying) {
      await active.play();
      this.isPlayingState = true;
    }
  }

  async play(): Promise<void> {
    const { active } = this.ensureDecks();
    this.ensureWebAudioGraph();
    if (!active.src) return;
    await active.play();
    this.isPlayingState = true;
  }

  pause(): void {
    this.clearStallTimer();
    this.deckA?.pause();
    this.deckB?.pause();
    this.isPlayingState = false;
  }

  seek(seconds: number): void {
    const { active } = this.ensureDecks();
    const dur = Number.isFinite(active.duration) ? active.duration : seconds;
    active.currentTime = Math.max(0, Math.min(dur, seconds));
  }

  setVolume(value: number): void {
    this.volumeValue = Math.max(0, Math.min(1, value));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volumeValue, this.ctx.currentTime, 0.02);
    } else {
      if (this.deckA) this.deckA.volume = this.volumeValue;
      if (this.deckB) this.deckB.volume = this.volumeValue;
    }
  }

  getVolume(): number {
    return this.volumeValue;
  }

  getCurrentTime(): number {
    const { active } = this.ensureDecks();
    return active.currentTime ?? 0;
  }

  getDuration(): number {
    const { active } = this.ensureDecks();
    const dur = active.duration ?? 0;
    return Number.isFinite(dur) ? dur : 0;
  }

  onTimeUpdate(listener: TimeListener): () => void {
    this.timeListeners.add(listener);
    return () => this.timeListeners.delete(listener);
  }

  onEnded(listener: EndListener): () => void {
    this.endListeners.add(listener);
    return () => this.endListeners.delete(listener);
  }

  onStall(listener: StallListener): () => void {
    this.stallListeners.add(listener);
    return () => this.stallListeners.delete(listener);
  }

  onBuffering(listener: BufferingListener): () => void {
    this.bufferingListeners.add(listener);
    return () => this.bufferingListeners.delete(listener);
  }

  getFrequencyMetrics(): AudioMetrics {
    if (!this.analyser || !this.freqBins || !this.isPlayingState || !this.ctx) {
      return { bassEnergy: 0, vocalEnergy: 0, overallEnergy: 0 };
    }

    this.analyser.getByteFrequencyData(this.freqBins);
    const sampleRate = this.ctx.sampleRate || 48000;
    const binHz = sampleRate / this.analyser.fftSize;

    let bassSum = 0;
    let bassCount = 0;
    let vocalSum = 0;
    let vocalCount = 0;
    let totalSum = 0;

    for (let i = 0; i < this.freqBins.length; i += 1) {
      const freq = i * binHz;
      const val = this.freqBins[i] / 255;
      totalSum += val;

      if (freq <= 220) {
        bassSum += val;
        bassCount += 1;
      } else if (freq >= 250 && freq <= 3200) {
        vocalSum += val;
        vocalCount += 1;
      }
    }

    const bassEnergy = bassCount > 0 ? Math.min(1, (bassSum / bassCount) * 1.15) : 0;
    const vocalEnergy = vocalCount > 0 ? Math.min(1, (vocalSum / vocalCount) * 1.25) : 0;
    const overallEnergy = Math.min(1, totalSum / Math.max(1, this.freqBins.length));
    return { bassEnergy, vocalEnergy, overallEnergy };
  }
}

export const audioEngine = new AudioEngine();
