import React, { useEffect, useRef } from "react";
import { audioEngine } from "../../engine/audioEngine";
import {
  lerpPalette,
  paletteToNormalizedFloats,
} from "../../engine/colorExtractor";
import type { PaletteColors } from "../../types/music";

interface LavaLampBackgroundProps {
  palette: PaletteColors;
  isLyricsMode: boolean;
  isPlaying: boolean;
}

const VERTEX_SHADER = `
attribute vec2 a_position;
varying vec2 v_uv;
void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

/**
 * Dynamic, Flowing 256x256 GPU Lava Lamp Shader:
 * - Fluid domain-warped UV flow so blobs stretch, curl, and morph continuously
 * - Full-viewport roaming Lissajous orbits + rotating elliptical anisotropy
 * - Beat-reactive expansion & glow + triangular anti-banding dithering
 */
const FRAGMENT_SHADER = `
precision highp float;
varying vec2 v_uv;

uniform float u_time;
uniform float u_bass;
uniform float u_vocal;
uniform float u_lyricsMode;
uniform vec2 u_pointer;
uniform float u_pointerStrength;
uniform vec3 u_colors[5];

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float lavaBlob(vec2 uv, vec2 center, float radius, float angle, float stretch) {
  vec2 d = uv - center;
  float ca = cos(angle);
  float sa = sin(angle);
  vec2 rot = vec2(ca * d.x - sa * d.y, sa * d.x + ca * d.y);
  rot.x *= stretch;
  rot.y /= stretch;
  float dist2 = dot(rot, rot);
  return exp(-dist2 / (radius * radius));
}

void main() {
  float t = u_time;

  // Pointer gravitational attraction
  vec2 toPtr = u_pointer - v_uv;
  float ptrDist = length(toPtr);
  vec2 uv = v_uv + toPtr * (u_pointerStrength * 0.08 * exp(-ptrDist * 2.5));

  // Organic heated-wax fluid flow warp across the canvas
  float warpAmp = 0.085 + u_vocal * 0.055 + u_bass * 0.025;
  vec2 flow = vec2(
    sin(uv.y * 3.2 + t * 0.85) + 0.5 * cos(uv.x * 2.4 - t * 0.62),
    cos(uv.x * 3.0 - t * 0.78) + 0.5 * sin(uv.y * 2.6 + t * 0.68)
  );
  vec2 wuv = uv + flow * warpAmp;

  float bassScale = 1.0 + u_bass * 0.30;
  float vocalScale = 1.0 + u_vocal * 0.22;

  // 5 full-canvas roaming Lissajous lava orbs that collide, merge, and separate
  vec2 c0 = vec2(0.5 + 0.38 * sin(t * 0.46 + 0.4), 0.5 + 0.36 * cos(t * 0.34 + 1.1));
  vec2 c1 = vec2(0.5 + 0.40 * cos(t * 0.39 + 2.3), 0.5 + 0.38 * sin(t * 0.52 + 0.7));
  vec2 c2 = vec2(0.5 + 0.36 * sin(t * 0.33 + 3.9), 0.5 + 0.40 * cos(t * 0.44 + 2.8));
  vec2 c3 = vec2(0.5 + 0.41 * cos(t * 0.48 + 5.1), 0.5 + 0.35 * sin(t * 0.31 + 1.9));
  vec2 c4 = vec2(0.5 + 0.34 * sin(t * 0.57 + 1.5), 0.5 + 0.37 * cos(t * 0.41 + 4.3));

  c4 = mix(c4, u_pointer, u_pointerStrength * 0.30);

  float f0 = lavaBlob(wuv, c0, 0.42 * bassScale, t * 0.35, 1.25 + 0.15 * sin(t * 0.7));
  float f1 = lavaBlob(wuv, c1, 0.40 * vocalScale, -t * 0.29, 1.20 + 0.15 * cos(t * 0.6));
  float f2 = lavaBlob(wuv, c2, 0.38 * bassScale, t * 0.24, 1.30 + 0.12 * sin(t * 0.5));
  float f3 = lavaBlob(wuv, c3, 0.40 * vocalScale, -t * 0.37, 1.18 + 0.14 * cos(t * 0.8));
  float f4 = lavaBlob(wuv, c4, 0.35 * (1.0 + u_bass * 0.24), t * 0.42, 1.28);

  float w0 = f0 * f0 * 1.18;
  float w1 = f1 * f1 * 1.12;
  float w2 = f2 * f2 * 1.08;
  float w3 = f3 * f3 * 1.08;
  float w4 = f4 * f4 * 0.96;

  float total = w0 + w1 + w2 + w3 + w4 + 0.05;
  vec3 deepFloor = mix(u_colors[0], u_colors[3], 0.5) * 0.22;

  vec3 col = (
    u_colors[0] * w0 +
    u_colors[1] * w1 +
    u_colors[2] * w2 +
    u_colors[3] * w3 +
    u_colors[4] * w4 +
    deepFloor * 0.05
  ) / total;

  // Dynamic beat-reactive glow + lyrics contrast balance
  float glow = 0.94 + u_bass * 0.28;
  float modeContrast = mix(0.92, 0.70, u_lyricsMode);
  col *= glow * modeContrast;

  // Smooth vignette
  float vig = smoothstep(1.15, 0.20, distance(v_uv, vec2(0.5)));
  col *= mix(0.62, 1.0, vig);

  // Anti-banding triangular dithering
  float dither = (hash12(gl_FragCoord.xy + fract(t) * 100.0) - 0.5) / 255.0;
  col = clamp(col + dither, 0.0, 1.0);

  gl_FragColor = vec4(col, 1.0);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export const LavaLampBackground: React.FC<LavaLampBackgroundProps> = React.memo(
  ({ palette, isLyricsMode, isPlaying }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const currentPaletteRef = useRef<PaletteColors>(palette);
    const fromPaletteRef = useRef<PaletteColors>(palette);
    const targetPaletteRef = useRef<PaletteColors>(palette);
    const transitionStartRef = useRef<number>(performance.now());
    const lyricsModeRef = useRef<number>(isLyricsMode ? 1 : 0);
    const lyricsTargetRef = useRef<number>(isLyricsMode ? 1 : 0);
    const isPlayingRef = useRef<boolean>(isPlaying);

    const pointerRef = useRef({ x: 0.5, y: 0.5, strength: 0, targetStrength: 0 });

    useEffect(() => {
      fromPaletteRef.current = currentPaletteRef.current;
      targetPaletteRef.current = palette;
      transitionStartRef.current = performance.now();
    }, [palette]);

    useEffect(() => {
      lyricsTargetRef.current = isLyricsMode ? 1 : 0;
    }, [isLyricsMode]);

    useEffect(() => {
      isPlayingRef.current = isPlaying;
    }, [isPlaying]);

    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      const gl = canvas.getContext("webgl", {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: "low-power",
      });

      let rafId = 0;
      let simTime = 0;
      let lastTimestamp = performance.now();
      let bassSmooth = 0;
      let vocalSmooth = 0;

      if (gl) {
        const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
        const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
        const program = vs && fs ? gl.createProgram() : null;

        if (program && vs && fs) {
          gl.attachShader(program, vs);
          gl.attachShader(program, fs);
          gl.linkProgram(program);

          if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
            gl.useProgram(program);

            const buffer = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.bufferData(
              gl.ARRAY_BUFFER,
              new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
              gl.STATIC_DRAW,
            );
            const posLoc = gl.getAttribLocation(program, "a_position");
            gl.enableVertexAttribArray(posLoc);
            gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

            const uTime = gl.getUniformLocation(program, "u_time");
            const uBass = gl.getUniformLocation(program, "u_bass");
            const uVocal = gl.getUniformLocation(program, "u_vocal");
            const uLyricsMode = gl.getUniformLocation(program, "u_lyricsMode");
            const uPointer = gl.getUniformLocation(program, "u_pointer");
            const uPointerStrength = gl.getUniformLocation(program, "u_pointerStrength");
            const uColors = gl.getUniformLocation(program, "u_colors");

              const renderWebGL = (now: number) => {
                if (typeof document !== "undefined" && document.hidden) {
                  lastTimestamp = now;
                  rafId = requestAnimationFrame(renderWebGL);
                  return;
                }
                // P2-6: Cap Lava Lamp at ~30fps to save mobile GPU/battery
                if (now - lastTimestamp < 32) {
                  rafId = requestAnimationFrame(renderWebGL);
                  return;
                }
                const dt = Math.min(0.06, (now - lastTimestamp) / 1000);
                lastTimestamp = now;

              const elapsed = (now - transitionStartRef.current) / 1200;
              const t = Math.min(1, Math.max(0, elapsed));
              const eased = t * t * (3 - 2 * t);
              const activePal = lerpPalette(
                fromPaletteRef.current,
                targetPaletteRef.current,
                eased,
              );
              currentPaletteRef.current = activePal;

              lyricsModeRef.current += (lyricsTargetRef.current - lyricsModeRef.current) * 0.08;

              const metrics = audioEngine.getFrequencyMetrics();
              bassSmooth += (metrics.bassEnergy - bassSmooth) * 0.22;
              vocalSmooth += (metrics.vocalEnergy - vocalSmooth) * 0.16;

              // Lively liquid motion: brisk drift when playing, 1.4x boost in lyrics mode
              const baseSpeed = isPlayingRef.current ? 1.35 : 0.62;
              const lyricsSpeedBoost = 1 + lyricsModeRef.current * 0.4;
              const energyBoost = 1 + vocalSmooth * 0.65 + bassSmooth * 0.35;
              simTime += dt * baseSpeed * lyricsSpeedBoost * energyBoost;

              pointerRef.current.strength +=
                (pointerRef.current.targetStrength - pointerRef.current.strength) * 0.08;

              gl.viewport(0, 0, canvas.width, canvas.height);
              gl.uniform1f(uTime, simTime);
              gl.uniform1f(uBass, bassSmooth);
              gl.uniform1f(uVocal, vocalSmooth);
              gl.uniform1f(uLyricsMode, lyricsModeRef.current);
              gl.uniform2f(uPointer, pointerRef.current.x, pointerRef.current.y);
              gl.uniform1f(uPointerStrength, pointerRef.current.strength);
              gl.uniform3fv(uColors, new Float32Array(paletteToNormalizedFloats(activePal)));

              gl.drawArrays(gl.TRIANGLES, 0, 6);
              rafId = requestAnimationFrame(renderWebGL);
            };

            rafId = requestAnimationFrame(renderWebGL);
            return () => cancelAnimationFrame(rafId);
          }
        }
      }

      // Canvas 2D fallback at 256x256
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const render2D = (now: number) => {
        if (typeof document !== "undefined" && document.hidden) {
          lastTimestamp = now;
          rafId = requestAnimationFrame(render2D);
          return;
        }
        if (now - lastTimestamp < 32) {
          rafId = requestAnimationFrame(render2D);
          return;
        }
        const dt = Math.min(0.06, (now - lastTimestamp) / 1000);
        lastTimestamp = now;
        const elapsed = Math.min(1, (now - transitionStartRef.current) / 1200);
        const activePal = lerpPalette(fromPaletteRef.current, targetPaletteRef.current, elapsed);
        currentPaletteRef.current = activePal;

        lyricsModeRef.current += (lyricsTargetRef.current - lyricsModeRef.current) * 0.08;
        const metrics = audioEngine.getFrequencyMetrics();
        bassSmooth += (metrics.bassEnergy - bassSmooth) * 0.22;
        simTime += dt * (1.25 + lyricsModeRef.current * 0.45);

        ctx.fillStyle = "#08080b";
        ctx.fillRect(0, 0, 256, 256);
        ctx.globalCompositeOperation = "screen";

        activePal.forEach((hex, idx) => {
          const cx = 128 + Math.sin(simTime * (0.45 + idx * 0.08) + idx * 1.4) * 96;
          const cy = 128 + Math.cos(simTime * (0.38 + idx * 0.07) + idx * 2.1) * 96;
          const radius = 112 + bassSmooth * 34;
          const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, radius);
          grad.addColorStop(0, hex);
          grad.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(cx, cy, radius, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.globalCompositeOperation = "source-over";
        rafId = requestAnimationFrame(render2D);
      };
      rafId = requestAnimationFrame(render2D);
      return () => cancelAnimationFrame(rafId);
    }, []);

    const updatePointer = (clientX: number, clientY: number, rect: DOMRect) => {
      const nx = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      const ny = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / Math.max(1, rect.height)));
      pointerRef.current.x = nx;
      pointerRef.current.y = ny;
      pointerRef.current.targetStrength = 1;
    };

    return (
      <div
        className="absolute inset-0 overflow-hidden bg-black select-none"
        onPointerMove={(e) => updatePointer(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect())}
        onPointerLeave={() => {
          pointerRef.current.targetStrength = 0;
        }}
      >
        <canvas
          ref={canvasRef}
          width={128}
          height={128}
          className="w-full h-full object-cover"
          aria-hidden="true"
        />
        <div
          className="absolute inset-0 pointer-events-none transition-colors duration-500"
          style={{
            background: isLyricsMode
              ? "linear-gradient(180deg, rgba(0,0,0,0.34) 0%, rgba(0,0,0,0.20) 50%, rgba(0,0,0,0.38) 100%)"
              : "linear-gradient(180deg, rgba(0,0,0,0.16) 0%, rgba(0,0,0,0.06) 50%, rgba(0,0,0,0.22) 100%)",
          }}
        />
      </div>
    );
  },
);
