import type { LyricNode, LyricWord } from "../types/music";

const LINE_TAG_RE = /\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;
const WORD_TAG_RE = /<(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?>\s*([^<]*)/g;
const INTERLUDE_THRESHOLD_SECONDS = 5.0;
const SEEK_PREROLL_SECONDS = 0.15;

export function parseTimestamp(minStr: string, secStr: string, fracStr?: string): number {
  const mins = Number.parseInt(minStr, 10);
  const secs = Number.parseInt(secStr, 10);
  if (!fracStr) return mins * 60 + secs;
  const padded = fracStr.padEnd(3, "0").slice(0, 3);
  const ms = Number.parseInt(padded, 10);
  return mins * 60 + secs + ms / 1000;
}

function buildWordsForLine(rawText: string, startTime: number, endTime: number): LyricWord[] {
  const enhancedMatches = Array.from(rawText.matchAll(WORD_TAG_RE));
  if (enhancedMatches.length > 0) {
    const words: LyricWord[] = [];
    for (let i = 0; i < enhancedMatches.length; i += 1) {
      const m = enhancedMatches[i];
      const wStart = parseTimestamp(m[1], m[2], m[3]);
      const next = enhancedMatches[i + 1];
      const wEnd = next ? parseTimestamp(next[1], next[2], next[3]) : endTime;
      const chunk = m[4].trim();
      if (chunk) {
        words.push({
          text: chunk,
          startTime: wStart,
          endTime: Math.max(wStart + 0.08, wEnd),
        });
      }
    }
    if (words.length > 0) return words;
  }

  // Fallback for standard line-level LRC: distribute timing proportionally by word weight
  const cleanText = rawText.replace(/<\d{1,3}:\d{2}(?:\.\d{1,3})?>/g, "").trim();
  const tokens = cleanText.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const totalChars = tokens.reduce((acc, w) => acc + Math.max(2, w.length), 0);
  const span = Math.max(0.4, endTime - startTime);
  let cursor = startTime;

  return tokens.map((token, idx) => {
    const weight = Math.max(2, token.length) / totalChars;
    const duration = span * weight;
    const wStart = cursor;
    const wEnd = idx === tokens.length - 1 ? endTime : cursor + duration;
    cursor = wEnd;
    return {
      text: token,
      startTime: wStart,
      endTime: wEnd,
    };
  });
}

/**
 * Parse LRC text into ordered LyricNodes including >5s instrumental interludes.
 */
export function parseLrc(lrcText: string | null | undefined, trackDurationSeconds = 240): LyricNode[] {
  if (!lrcText || !lrcText.trim()) return [];

  interface RawEntry {
    time: number;
    text: string;
  }

  const rawEntries: RawEntry[] = [];
  const lines = lrcText.split(/\r?\n/);

  for (const line of lines) {
    const matches = Array.from(line.matchAll(LINE_TAG_RE));
    if (matches.length === 0) continue;
    const text = line.replace(LINE_TAG_RE, "").trim();
    for (const m of matches) {
      const time = parseTimestamp(m[1], m[2], m[3]);
      rawEntries.push({ time, text });
    }
  }

  rawEntries.sort((a, b) => a.time - b.time);

  const nodes: LyricNode[] = [];

  // Intro instrumental interlude if vocals begin after > 5s
  if (rawEntries.length > 0 && rawEntries[0].time > INTERLUDE_THRESHOLD_SECONDS) {
    nodes.push({
      id: "interlude-intro",
      type: "interlude",
      startTime: 0,
      endTime: rawEntries[0].time,
      text: "• • •",
      words: [],
    });
  }

  for (let i = 0; i < rawEntries.length; i += 1) {
    const curr = rawEntries[i];
    const next = rawEntries[i + 1];
    const rawEnd = next ? next.time : Math.max(curr.time + 4.5, trackDurationSeconds);

    // Explicit blank tag line marks instrumental break
    if (!curr.text) {
      if (rawEnd - curr.time >= INTERLUDE_THRESHOLD_SECONDS) {
        nodes.push({
          id: `interlude-${i}`,
          type: "interlude",
          startTime: curr.time,
          endTime: rawEnd,
          text: "• • •",
          words: [],
        });
      }
      continue;
    }

    const lineEnd = next ? Math.min(rawEnd, curr.time + 8.0) : rawEnd;
    const cleanText = curr.text.replace(/<\d{1,3}:\d{2}(?:\.\d{1,3})?>/g, "").trim();

    nodes.push({
      id: `line-${i}-${curr.time.toFixed(2)}`,
      type: "line",
      startTime: curr.time,
      endTime: Math.max(curr.time + 0.5, lineEnd),
      text: cleanText,
      words: buildWordsForLine(curr.text, curr.time, Math.max(curr.time + 0.5, lineEnd)),
    });

    // Inject >5s interlude gap indicator between active lyric lines
    if (next && next.time - curr.time > INTERLUDE_THRESHOLD_SECONDS + 2.5) {
      const gapStart = curr.time + 3.2;
      if (next.time - gapStart >= INTERLUDE_THRESHOLD_SECONDS) {
        nodes.push({
          id: `interlude-gap-${i}`,
          type: "interlude",
          startTime: gapStart,
          endTime: next.time,
          text: "• • •",
          words: [],
        });
      }
    }
  }

  return nodes;
}

export function findActiveLyricIndex(nodes: LyricNode[], currentTime: number): number {
  if (nodes.length === 0) return -1;
  let active = -1;
  for (let i = 0; i < nodes.length; i += 1) {
    if (currentTime >= nodes[i].startTime - 0.08) {
      active = i;
    } else {
      break;
    }
  }
  return active;
}

/**
 * Tap-to-seek pre-rolls by 0.15s for natural vocal phrasing.
 */
export function getSeekTimeForLyric(node: LyricNode): number {
  return Math.max(0, Number((node.startTime - SEEK_PREROLL_SECONDS).toFixed(3)));
}
