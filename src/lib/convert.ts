/**
 * Archive Studio conversion engine — everything runs on-device.
 *
 * PDF work is done with pdfjs (documents → images / text) and jsPDF
 * (images / text → documents, see `lib/pdf.ts`). Audio extraction decodes the
 * video's soundtrack through WebAudio and re-encodes it (MP3 via LAME, WAV
 * natively; M4A / OGG through MediaRecorder where the browser ships the
 * encoder). Audio-to-video renders onto a canvas and records it together with
 * the soundtrack, so no server ever sees a file.
 */
import * as pdfjsLib from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { Mp3Encoder } from "@breezystack/lamejs";
import JSZip from "jszip";
import { slidesToPdf } from "./pdf";
import { saveExport } from "./native-save";

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

const LONG_IMAGE_WIDTH = 1400;
const MAX_LONG_IMAGE_HEIGHT = 18_000; // keep canvas memory sane
const PDF_RASTER_SCALE = 1.5; // CSS px → rendered px (≈144dpi)

function baseName(name: string): string {
  return name.replace(/\.[^.]*$/, "").slice(0, 60) || "export";
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [head, body] = dataUrl.split(",");
  const mime = /:(.*?);/.exec(head)?.[1] ?? "image/png";
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

function dataUrlToFile(dataUrl: string, name: string): File {
  const blob = dataUrlToBlob(dataUrl);
  return new File([blob], name, { type: blob.type });
}

// ── PDF → rasters / text ────────────────────────────────────────────────────

/** Internal: render every page of a PDF as a canvas at PDF_RASTER_SCALE. */
async function renderPdfCanvases(
  data: ArrayBuffer,
  onPage?: (done: number, total: number) => void,
): Promise<HTMLCanvasElement[]> {
  const doc = await pdfjsLib.getDocument({ data }).promise;
  const canvases: HTMLCanvasElement[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: PDF_RASTER_SCALE });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    canvases.push(canvas);
    onPage?.(i, doc.numPages);
  }
  return canvases;
}

/** Render every PDF page as a separate PNG blob. */
export async function pdfToImages(
  file: File,
  onPage?: (done: number, total: number) => void,
): Promise<Array<{ blob: Blob; fileName: string }>> {
  const canvases = await renderPdfCanvases(await file.arrayBuffer(), onPage);
  const base = baseName(file.name);
  return canvases.map((canvas, i) => ({
    blob: dataUrlToBlob(canvas.toDataURL("image/png")),
    fileName: `${base}-page-${String(i + 1).padStart(2, "0")}.png`,
  }));
}

/**
 * Fuse every PDF page into one tall "long image" (the reading-strip format
 * popular for comics, storyboards and chat exports).
 */
export async function pdfToLongImage(
  file: File,
  onPage?: (done: number, total: number) => void,
): Promise<{ blob: Blob; fileName: string }> {
  const canvases = await renderPdfCanvases(await file.arrayBuffer(), onPage);
  if (canvases.length === 0) throw new Error("The PDF has no pages");

  // Uniform width for a clean strip; squeeze the whole strip if its height
  // would breach the canvas raster limit on very tall documents.
  const widest = Math.max(...canvases.map((c) => c.width));
  const rawHeight = canvases.reduce((a, c) => a + (c.height / c.width), 0) * LONG_IMAGE_WIDTH;
  const squeeze = rawHeight > MAX_LONG_IMAGE_HEIGHT ? MAX_LONG_IMAGE_HEIGHT / rawHeight : 1;
  const outW = Math.max(1, Math.round(LONG_IMAGE_WIDTH * squeeze));
  const total = Math.max(1, Math.round(rawHeight * squeeze));

  const strip = document.createElement("canvas");
  strip.width = outW;
  strip.height = total;
  const ctx = strip.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, total);

  let y = 0;
  canvases.forEach((canvas, i) => {
    const h = Math.round((canvas.height / canvas.width) * outW);
    ctx.drawImage(canvas, 0, y, outW, h);
    y += h;
    onPage?.(i + 1, canvases.length);
  });

  return {
    blob: dataUrlToBlob(strip.toDataURL("image/jpeg", 0.9)),
    fileName: `${baseName(file.name)}-long-image-${Date.now()}.jpg`,
  };
}

/** Extract the text content of every PDF page in reading order. */
export async function pdfToText(
  file: File,
  onPage?: (done: number, total: number) => void,
): Promise<string> {
  const doc = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  let text = "";
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    for (const item of content.items) {
      if (!("str" in item)) continue;
      // pdfjs sets hasEOL between text runs — turn it into a real line break.
      text += item.str + ("hasEOL" in item && item.hasEOL ? "\n" : "");
    }
    text += "\n\n";
    onPage?.(i, doc.numPages);
  }
  return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ── Images / slides → PDF ───────────────────────────────────────────────────

export {
  slidesToPdf as imagesToPdf,
  textToPdf,
} from "./pdf";
export type { SlideToPdfOptions } from "./pdf";

// ── Long image → PDF (panorama slicing) ─────────────────────────────────────

/**
 * Slice one tall image back into edge-to-edge portrait A4 pages so a long
 * screenshot or comic strip prints/paginates cleanly.
 */
export async function longImageToPdf(
  file: File,
  onPage?: (done: number, total: number) => void,
): Promise<{ blob: Blob; fileName: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not read ${file.name}`));
      el.src = url;
    });

    const pageW = 210; // mm — A4 portrait
    const pageH = 297; // mm
    const mmPerPx = pageW / img.width;
    const pagePx = Math.max(1, Math.floor(pageH / mmPerPx));
    const pageCount = Math.max(1, Math.ceil(img.height / pagePx));

    // Render each slice as a full-bleed JPEG, then reuse the battle-tested
    // page tiling in lib/pdf.ts to lay them on A4 pages.
    const sliceCanvas = document.createElement("canvas");
   const slices: File[] = [];
    for (let i = 0; i < pageCount; i++) {
      const from = i * pagePx;
      const h = Math.min(pagePx, img.height - from);
      sliceCanvas.width = img.width;
      sliceCanvas.height = h;
      const ctx = sliceCanvas.getContext("2d");
      if (!ctx) throw new Error("Canvas unavailable");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, sliceCanvas.width, h);
      ctx.drawImage(img, 0, from, img.width, h, 0, 0, img.width, h);
      slices.push(dataUrlToFile(sliceCanvas.toDataURL("image/jpeg", 0.9), `slice-${i}.jpg`));
      onPage?.(i + 1, pageCount);
    }

    const out = await slidesToPdf(slices, {
      margin: 0,
      page: "a4-portrait",
      fit: "cover",
    });
    return { blob: out.blob, fileName: `${baseName(file.name)}-pages-${Date.now()}.pdf` };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ── Zip helper for multi-file outputs ───────────────────────────────────────

export async function filesToZip(
  files: Array<{ blob: Blob; fileName: string }>,
  zipName: string,
): Promise<{ blob: Blob; fileName: string }> {
  const zip = new JSZip();
  for (const f of files) zip.file(f.fileName, f.blob);
  const blob = await zip.generateAsync({ type: "blob" });
  return { blob, fileName: `${zipName}-${Date.now()}.zip` };
}

// ── Video → Audio ───────────────────────────────────────────────────────────

export type AudioTargetId = "mp3" | "wav" | "m4a" | "ogg";

export interface AudioTarget {
  id: AudioTargetId;
  label: string;
  /** mp3/wav are always encodable here; M4A / OGG depend on the browser. */
  available: boolean;
}

function recorderSupported(mime: string): boolean {
  return typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(mime);
}

/** Formats the current browser can actually produce. */
export function availableAudioTargets(): AudioTarget[] {
  return [
    { id: "mp3", label: "MP3", available: true },
    { id: "wav", label: "WAV", available: true },
    { id: "m4a", label: "M4A", available: recorderSupported("audio/mp4") },
    { id: "ogg", label: "OGG", available: recorderSupported("audio/ogg;codecs=opus") },
  ];
}

/**
 * Decode an arbitrary media container's soundtrack to raw PCM through
 * WebAudio — works for MP4/WebM/MOV videos and bare audio files alike.
 */
export async function decodeAudio(file: File): Promise<AudioBuffer> {
  const Ctx = window.AudioContext;
  if (!Ctx) throw new Error("WebAudio is not available in this browser");
  const ctx = new Ctx();
  try {
    return await ctx.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new Error(
      "Could not decode this file's audio track — try MP4, MOV or WebM source videos.",
    );
  } finally {
    void ctx.close();
  }
}

/** 16-bit PCM WAV encoder (pure JS — instant, uncompressed). */
export function audioBufferToWav(buffer: AudioBuffer): Blob {
  const channels = Math.min(2, buffer.numberOfChannels);
  const sampleRate = buffer.sampleRate;
  const frames = buffer.length;
  const bytesPerSample = 2;
  const blockAlign = channels * bytesPerSample;
  const dataSize = frames * blockAlign;
  const out = new ArrayBuffer(44 + dataSize);
  const view = new DataView(out);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 8 * bytesPerSample, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  const channelData: Float32Array[] = [];
  for (let c = 0; c < channels; c++) channelData.push(buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < channels; c++) {
      const sample = Math.max(-1, Math.min(1, channelData[c][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([out], { type: "audio/wav" });
}

/** Encode an AudioBuffer to MP3 (LAME, 128 kbps) with chunked progress. */
export async function audioBufferToMp3(
  buffer: AudioBuffer,
  onProgress?: (pct: number) => void,
): Promise<Blob> {
  const channels = Math.min(2, buffer.numberOfChannels);
  const encoder = new Mp3Encoder(channels, buffer.sampleRate, 128);
  const left = buffer.getChannelData(0);
  const right = channels > 1 ? buffer.getChannelData(1) : null;

  const BLOCK = 1152 * 32; // frames per tick — keeps the tab responsive
  const toInt16 = (src: Float32Array, from: number, count: number): Int16Array => {
    const out = new Int16Array(count);
    for (let i = 0; i < count; i++) {
      const s = Math.max(-1, Math.min(1, src[from + i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  };

  const chunks: Uint8Array[] = [];
  for (let pos = 0; pos < buffer.length; pos += BLOCK) {
    const count = Math.min(BLOCK, buffer.length - pos);
    const chunk = right
      ? encoder.encodeBuffer(toInt16(left, pos, count), toInt16(right, pos, count))
      : encoder.encodeBuffer(toInt16(left, pos, count));
    if (chunk.length > 0) chunks.push(new Uint8Array(chunk));
    onProgress?.(Math.min(99, Math.round((pos / buffer.length) * 100)));
    // Yield so the progress bar paints on very long tracks.
    await new Promise((r) => setTimeout(r, 0));
  }
  const tail = encoder.flush();
  if (tail.length > 0) chunks.push(new Uint8Array(tail));
  onProgress?.(100);
  return new Blob(chunks as BlobPart[], { type: "audio/mpeg" });
}

/**
 * Capture a media file's audio track via MediaRecorder for the M4A / OGG
 * targets (browser-dependent). Runs at playback speed with progress driven by
 * the element clock.
 */
export async function transcodeAudioRealtime(
  file: File,
  mime: string,
  onProgress?: (pct: number) => void,
  signal?: { aborted: boolean },
): Promise<{ blob: Blob; ext: string }> {
  const url = URL.createObjectURL(file);
  const media = document.createElement(file.type.startsWith("video") ? "video" : "audio");
  media.src = url;
  media.volume = 1;
  media.muted = true; // nobody in the room should hear the export
  media.preload = "auto";

  const ctx = new AudioContext();
  const source = ctx.createMediaElementSource(media);
  const destination = ctx.createMediaStreamDestination();
  source.connect(destination);
  // A muted element feeds WebAudio in every mainstream browser, and the graph
  // is only connected to the recording destination — no speakers required.

  const recorder = new MediaRecorder(destination.stream, { mimeType: mime });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  return await new Promise<{ blob: Blob; ext: string }>((resolve, reject) => {
    let timer = 0;
    let done = false;
    const stopOnce = () => {
      if (done) return;
      done = true;
      window.clearInterval(timer);
      URL.revokeObjectURL(url);
      void ctx.close();
      if (recorder.state !== "inactive") recorder.stop();
    };

    recorder.onerror = () => {
      stopOnce();
      reject(new Error("The browser failed to record this audio format."));
    };
    recorder.onstop = () => {
      if (signal?.aborted) {
        reject(new Error("cancelled"));
        return;
      }
      const ext = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "audio";
      resolve({ blob: new Blob(chunks, { type: mime }), ext });
    };
    media.onloadedmetadata = () => {
      recorder.start(500);
      void media.play();
      timer = window.setInterval(() => {
        const pct =
          media.duration > 0 ? Math.round((media.currentTime / media.duration) * 100) : 0;
        onProgress?.(Math.min(99, pct));
        if (signal?.aborted) {
          media.pause();
          stopOnce();
        }
      }, 250);
    };
    media.onended = () => {
      onProgress?.(100);
      stopOnce();
    };
    media.onerror = () => {
      stopOnce();
      reject(new Error("Could not open this file."));
    };
  });
}

export interface VideoToAudioResult {
  blob: Blob;
  fileName: string;
  usedTarget: AudioTargetId;
}

/** Full video → audio pipeline for one target format. */
export async function videoToAudio(
  file: File,
  target: AudioTargetId,
  onProgress?: (pct: number) => void,
  cancel?: { aborted: boolean },
): Promise<VideoToAudioResult> {
  if (target === "mp3") {
    const buffer = await decodeAudio(file);
    const blob = await audioBufferToMp3(buffer, onProgress);
    return { blob, fileName: `${baseName(file.name)}-audio-${Date.now()}.mp3`, usedTarget: "mp3" };
  }
  if (target === "wav") {
    onProgress?.(25);
    const buffer = await decodeAudio(file);
    onProgress?.(70);
    const blob = audioBufferToWav(buffer);
    onProgress?.(100);
    return { blob, fileName: `${baseName(file.name)}-audio-${Date.now()}.wav`, usedTarget: "wav" };
  }

  const targetInfo = availableAudioTargets().find((t) => t.id === target)!;
  if (!targetInfo.available) {
    throw new Error(
      `${targetInfo.label} encoding is not available in this browser — use MP3 or WAV instead.`,
    );
  }
  const { blob, ext } = await transcodeAudioRealtime(
    file,
    target === "m4a" ? "audio/mp4" : "audio/ogg;codecs=opus",
    onProgress,
    cancel,
  );
  return { blob, fileName: `${baseName(file.name)}-audio-${Date.now()}.${ext}`, usedTarget: target };
}

// ── Audio → Video (image / video background + soundtrack) ───────────────────

export type BackgroundKind = "image" | "video";

export interface RenderOptions {
  audio: File;
  background: File;
  kind: BackgroundKind;
  onProgress?: (pct: number) => void;
  cancel?: { aborted: boolean };
}

const VIDEO_MIMES = [
  "video/mp4;codecs=avc1.42E01E,mp4a.40.2",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

function pickVideoMime(): string {
  if (typeof MediaRecorder === "undefined") throw new Error("MediaRecorder is not available");
  for (const mime of VIDEO_MIMES) {
    if (MediaRecorder.isTypeSupported(mime)) return mime;
  }
  throw new Error("No supported video encoder in this browser");
}

/** Draw `media` edge-to-edge on the canvas (cover fit), centred. */
function drawCover(
  ctx: CanvasRenderingContext2D,
  media: HTMLImageElement | HTMLVideoElement,
  w: number,
  h: number,
) {
  const mw = media instanceof HTMLVideoElement ? media.videoWidth : media.width;
  const mh = media instanceof HTMLVideoElement ? media.videoHeight : media.height;
  if (!mw || !mh) return;
  const scale = Math.max(w / mw, h / mh);
  const dw = mw * scale;
  const dh = mh * scale;
  ctx.drawImage(media as CanvasImageSource, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

/**
 * Combine a soundtrack with a still image or looping video background into a
 * rendered video file. Runs at playback speed (real time) — the caller shows a
 * progress bar and may cancel via `cancel`.
 */
export async function renderAudioVideo(
  opts: RenderOptions,
): Promise<{ blob: Blob; fileName: string; mime: string }> {
  const mime = pickVideoMime();
  const { audio, background, kind, onProgress, cancel } = opts;

  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");

  // Background media --------------------------------------------------------
  let bgEl: HTMLImageElement | HTMLVideoElement;
  if (kind === "image") {
    const img = new Image();
    await new Promise<HTMLImageElement>((resolve, reject) => {
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Could not read the background image"));
      img.src = URL.createObjectURL(background);
    });
    bgEl = img;
  } else {
    const video = document.createElement("video");
    video.muted = true;
    video.loop = true;
    video.src = URL.createObjectURL(background);
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error("Could not read the background video"));
    });
    bgEl = video;
  }

  // Audio graph -------------------------------------------------------------
  const audioUrl = URL.createObjectURL(audio);
  const audioEl = document.createElement("audio");
  audioEl.src = audioUrl;
  await new Promise<void>((resolve, reject) => {
    audioEl.onloadedmetadata = () => resolve();
    audioEl.onerror = () => reject(new Error("Could not read the audio file"));
  });
  const audioCtx = new AudioContext();
  const source = audioCtx.createMediaElementSource(audioEl);
  const destination = audioCtx.createMediaStreamDestination();
  source.connect(destination); // recorder only — no monitor feed, so silent
  if (audioCtx.state === "suspended") await audioCtx.resume();

  const stream = canvas.captureStream(30);
  destination.stream.getAudioTracks().forEach((track) => stream.addTrack(track));

  const recorder = new MediaRecorder(stream, {
    mimeType: mime,
    videoBitsPerSecond: 3_000_000,
    audioBitsPerSecond: 128_000,
  });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  const cleanup = () => {
    audioEl.pause();
    if (bgEl instanceof HTMLVideoElement) bgEl.pause();
    URL.revokeObjectURL(audioUrl);
    void audioCtx.close();
  };

  const finished = new Promise<{ blob: Blob; fileName: string; mime: string }>((resolve) => {
    recorder.onstop = () => {
      const ext = mime.startsWith("video/mp4") ? "mp4" : "webm";
      resolve({
        blob: new Blob(chunks, { type: mime }),
        fileName: `${baseName(audio.name)}-video-${Date.now()}.${ext}`,
        mime,
      });
    };
  });

  const stopRecording = () => {
    try {
      if (recorder.state !== "inactive") recorder.stop();
    } catch {
      /* already stopped */
    }
  };

  try {
    const duration = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : 0;
    if (duration <= 0) throw new Error("Could not determine the audio length");

    // Paint + record. rAF drives frames; the audio element drives time.
    if (bgEl instanceof HTMLVideoElement) await bgEl.play();
    drawCover(ctx, bgEl, canvas.width, canvas.height);
    recorder.start(250);
    await audioEl.play();

    requestAnimationFrame(function tick() {
      if (cancel?.aborted) {
        audioEl.pause();
        stopRecording();
        return;
      }
      drawCover(ctx, bgEl, canvas.width, canvas.height);
      const pct = Math.min(99, Math.round((audioEl.currentTime / duration) * 100));
      onProgress?.(pct);
      if (!audioEl.ended) requestAnimationFrame(tick);
      else onProgress?.(100);
    });

    await new Promise<void>((resolve) => {
      audioEl.onended = () => resolve();
      if (cancel) {
        // Poll-level abort fallback: the flag may flip while playback stalls.
        const abortWatch = window.setInterval(() => {
          if (cancel.aborted) {
            window.clearInterval(abortWatch);
            resolve();
          }
        }, 200);
        audioEl.addEventListener(
          "ended",
          () => window.clearInterval(abortWatch),
          { once: true },
        );
      }
    });

    if (cancel?.aborted) {
      stopRecording();
      cleanup();
      throw new Error("cancelled");
    }

    drawCover(ctx, bgEl, canvas.width, canvas.height);
    stopRecording();
    const result = await finished;
    cleanup();
    return result;
  } catch (err) {
    stopRecording();
    cleanup();
    if (cancel?.aborted) throw new Error("cancelled");
    throw err;
  }
}

export { saveExport as downloadExport };
