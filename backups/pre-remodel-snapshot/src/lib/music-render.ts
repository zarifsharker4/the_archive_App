/**
 * Deterministic offline stem renderer for the Music Vault.
 *
 * When a track's Cloud Storage object cannot be reached (bucket not mounted on
 * this build, device fully offline, or the master not uploaded yet), the
 * Download button must still deliver a playable, persistent file — otherwise
 * "download once, listen offline forever" is a promise the app cannot keep.
 *
 * This module renders a unique instrumental stem per track from the track's
 * `seed`: same seed, same audio, on every device and in every shell. It is a
 * real audio file (24-bit-clean 16-bit PCM wrapped in a WAV container), not a
 * Web Audio graph that needs a live context, so it can be stored in IndexedDB
 * and replayed by the background player with the network off.
 *
 * The renderer only ever runs when the bucket object is unavailable; a
 * configured bucket always wins and its bytes are stored verbatim.
 */

import type { MusicTrack } from "@/lib/music-vault";

/** 22.05 kHz mono keeps one stem around 1.2 MB while staying hifi for pads. */
const SAMPLE_RATE = 22050;
const BARS = 8;

const SCALES: Record<string, number[]> = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  major: [0, 2, 4, 5, 7, 9, 11],
};

const SCALE_ORDER = Object.keys(SCALES);

const PROGRESSIONS: number[][] = [
  [0, 5, 3, 4],
  [0, 3, 5, 4],
  [0, 5, 1, 4],
  [0, 2, 5, 4],
  [0, 4, 3, 4],
  [0, 6, 3, 4],
];

/** Small deterministic PRNG — the same seed always paints the same stem. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Scale degree → MIDI note, wrapping octaves instead of clamping. */
function scaleMidi(root: number, scale: number[], degree: number): number {
  const index = ((degree % 7) + 7) % 7;
  const octave = Math.floor(degree / 7);
  return root + scale[index] + octave * 12;
}

function offlineContextCtor(): typeof OfflineAudioContext | null {
  if (typeof window === "undefined") return null;
  const candidate =
    window.OfflineAudioContext ??
    (
      window as unknown as {
        webkitOfflineAudioContext?: typeof OfflineAudioContext;
      }
    ).webkitOfflineAudioContext;
  return candidate ?? null;
}

export interface StemRenderOptions {
  onPhase?: (phase: "rendering" | "encoding") => void;
}

export interface RenderedStem {
  blob: Blob;
  /** True runtime of the rendered file, so the UI never shows the master's. */
  durationSec: number;
}

/**
 * Render the track's offline stem and return it with its real runtime.
 * Throws only when the platform has no OfflineAudioContext at all.
 */
export async function renderTrackStem(
  track: MusicTrack,
  options: StemRenderOptions = {},
): Promise<RenderedStem> {
  const Ctor = offlineContextCtor();
  if (!Ctor) {
    throw new Error(
      "This browser cannot render offline audio (no OfflineAudioContext)",
    );
  }

  const rng = mulberry32(track.seed);
  const scaleName =
    SCALE_ORDER[Math.floor(rng() * SCALE_ORDER.length)] ?? "minor";
  const scale = SCALES[scaleName];
  const progression = PROGRESSIONS[Math.floor(rng() * PROGRESSIONS.length)];
  const root = 45 + Math.floor(rng() * 12); // A2 … G#3
  const padWave: OscillatorType = rng() > 0.55 ? "sawtooth" : "triangle";
  const arpWave: OscillatorType = rng() > 0.5 ? "triangle" : "square";
  const detune = 4 + Math.floor(rng() * 8);
  const barSeconds = (60 / track.bpm) * 4;
  const duration = Math.max(16, Math.min(48, barSeconds * BARS));
  const frames = Math.ceil(duration * SAMPLE_RATE);

  options.onPhase?.("rendering");
  const ctx = new Ctor(1, frames, SAMPLE_RATE);

  // ── Master bus + a short feedback delay for depth ───────────────────────
  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, 0);
  master.gain.linearRampToValueAtTime(0.85, Math.min(0.8, duration * 0.1));
  master.gain.setValueAtTime(0.85, Math.max(0.9, duration - 1.1));
  master.gain.linearRampToValueAtTime(0.0001, duration - 0.02);
  master.connect(ctx.destination);

  const delay = ctx.createDelay(1.5);
  delay.delayTime.value = Math.min(0.4, Math.max(0.18, 60 / track.bpm));
  const feedback = ctx.createGain();
  feedback.gain.value = 0.32;
  const wet = ctx.createGain();
  wet.gain.value = track.mood === "ambient" ? 0.24 : 0.16;
  delay.connect(feedback);
  feedback.connect(delay);
  delay.connect(wet);
  master.connect(delay);
  wet.connect(ctx.destination);

  // ── Pads ────────────────────────────────────────────────────────────────
  const padFilter = ctx.createBiquadFilter();
  padFilter.type = "lowpass";
  padFilter.frequency.value =
    track.mood === "synthwave" ? 1900 : track.mood === "ambient" ? 780 : 1250;
  padFilter.Q.value = 0.6;
  padFilter.connect(master);

  // ── Bass ────────────────────────────────────────────────────────────────
  const bassFilter = ctx.createBiquadFilter();
  bassFilter.type = "lowpass";
  bassFilter.frequency.value = 240;
  bassFilter.connect(master);

  // ── Arp / pluck ─────────────────────────────────────────────────────────
  const arpFilter = ctx.createBiquadFilter();
  arpFilter.type = "lowpass";
  arpFilter.frequency.value = track.mood === "ambient" ? 1200 : 2600;
  arpFilter.connect(master);
  arpFilter.connect(delay);

  const chordDegrees = [0, 2, 4] as const;
  const arpSteps =
    track.mood === "ambient" ? 4 : track.mood === "cinematic" ? 6 : 8;
  const barCount = Math.ceil(duration / barSeconds);

  for (let bar = 0; bar < barCount; bar += 1) {
    const start = bar * barSeconds;
    if (start >= duration - 0.2) break;
    const degree = progression[bar % progression.length] ?? 0;
    const barEnd = Math.min(duration, start + barSeconds);

    // Sustained pad chord.
    for (const voice of chordDegrees) {
      const midi = scaleMidi(root, scale, degree + voice);
      for (const offset of [-detune, detune]) {
        const osc = ctx.createOscillator();
        osc.type = padWave;
        osc.frequency.value = midiToHz(midi);
        osc.detune.value = offset;
        const gain = ctx.createGain();
        const attack = track.mood === "ambient" ? 1.1 : 0.45;
        const release = Math.min(1.2, barEnd - start - 0.1);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(0.032, start + attack);
        gain.gain.setValueAtTime(
          0.032,
          Math.max(start + attack, barEnd - release),
        );
        gain.gain.linearRampToValueAtTime(0.0001, barEnd);
        osc.connect(gain).connect(padFilter);
        osc.start(start);
        osc.stop(barEnd + 0.05);
      }
    }

    // Root bass pulse.
    const bassMidi =
      scaleMidi(root, scale, degree) - (track.mood === "cinematic" ? 24 : 12);
    const bass = ctx.createOscillator();
    bass.type = "sine";
    bass.frequency.value = midiToHz(bassMidi);
    const bassGain = ctx.createGain();
    bassGain.gain.setValueAtTime(0.0001, start);
    bassGain.gain.linearRampToValueAtTime(0.14, start + 0.03);
    bassGain.gain.exponentialRampToValueAtTime(0.0001, barEnd - 0.02);
    bass.connect(bassGain).connect(bassFilter);
    bass.start(start);
    bass.stop(barEnd);

    // Arpeggio — a fixed pattern per bar so it reads as a motif.
    const stepSeconds = barSeconds / arpSteps;
    const pattern = [0, 2, 4, 2, 1, 4, 2, 5];
    for (let step = 0; step < arpSteps; step += 1) {
      const at = start + step * stepSeconds;
      if (at >= duration - 0.1) break;
      const noteDegree = degree + (pattern[step % pattern.length] ?? 0);
      const midi = scaleMidi(root, scale, noteDegree) + 12;
      const note = ctx.createOscillator();
      note.type = arpWave;
      note.frequency.value = midiToHz(midi);
      const gain = ctx.createGain();
      const peak = track.mood === "synthwave" ? 0.055 : 0.035;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.linearRampToValueAtTime(peak, at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + stepSeconds * 0.9);
      note.connect(gain).connect(arpFilter);
      note.start(at);
      note.stop(at + stepSeconds);
    }

    // A soft heartbeat for the rhythmic moods; ambient/cinematic stay drumless.
    if (track.mood === "synthwave" || track.mood === "lofi") {
      const kicks = track.mood === "synthwave" ? [0, 1, 2, 3] : [0, 2];
      for (const beatIndex of kicks) {
        const at = start + beatIndex * (barSeconds / 4);
        if (at >= duration - 0.2) continue;
        const kick = ctx.createOscillator();
        kick.type = "sine";
        kick.frequency.setValueAtTime(120, at);
        kick.frequency.exponentialRampToValueAtTime(44, at + 0.14);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.linearRampToValueAtTime(
          track.mood === "lofi" ? 0.1 : 0.15,
          at + 0.008,
        );
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.26);
        kick.connect(gain).connect(master);
        kick.start(at);
        kick.stop(at + 0.3);
      }
    }
  }

  const rendered = await ctx.startRendering();
  options.onPhase?.("encoding");
  return {
    blob: new Blob([encodeWav(rendered)], { type: "audio/wav" }),
    durationSec: Math.round(rendered.duration),
  };
}

/** Minimal RIFF/WAVE PCM writer — no dependency, plays in every shell. */
function encodeWav(buffer: AudioBuffer): ArrayBuffer {
  const channel = buffer.getChannelData(0);
  const bytes = 44 + channel.length * 2;
  const out = new ArrayBuffer(bytes);
  const view = new DataView(out);
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeText(0, "RIFF");
  view.setUint32(4, bytes - 8, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeText(36, "data");
  view.setUint32(40, channel.length * 2, true);

  let offset = 44;
  for (let i = 0; i < channel.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, channel[i]));
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
    offset += 2;
  }
  return out;
}
