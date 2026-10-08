/**
 * Silent local ambient fallback for The Archive PWA.
 *
 * A ~12-second 44.1 kHz / mono / MP3 file filled with a low-level synthesized
 * drone (no external CORS dependency, no network request). The ambient engine
 * tries the real asset first; this file is the shipped local fallback when the
 * MP3 asset is missing/broken so "Apply" and the ambient toggle never hit an
 * external URL or a CORS error.
 */

export async function buildLocalDroneBlob(): Promise<Blob> {
  const sampleRate = 44100;
  const durationSec = 12;
  const totalFrames = Math.floor(sampleRate * durationSec);

  const ctx = new OfflineAudioContext(1, totalFrames, sampleRate);

  // Tone stack: sub + low fundamental + fifth, gentler detune for a smoother
  // ambient bed than the live engine's Web Audio graph.
  const layers = [
    { freq: 55.0, gain: 0.18, type: "sine" as OscillatorType, detune: -4 },
    { freq: 110.0, gain: 0.10, type: "triangle" as OscillatorType, detune: 4 },
    { freq: 164.81, gain: 0.05, type: "sine" as OscillatorType, detune: -2 },
    { freq: 220.0, gain: 0.04, type: "sine" as OscillatorType, detune: 6 },
  ];

  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = 420;
  filter.Q.value = 0.8;

  for (const layer of layers) {
    const osc = ctx.createOscillator();
    osc.type = layer.type;
    osc.frequency.value = layer.freq;
    osc.detune.value = layer.detune;
    const g = ctx.createGain();
    g.gain.value = layer.gain;
    osc.connect(g).connect(filter);
    osc.start();
  }

  // Slow breathing LFO on the low-pass cutoff.
  const lfo = ctx.createOscillator();
  lfo.frequency.value = 0.045;
  const lfoGain = ctx.createGain();
  lfoGain.gain.value = 160;
  lfo.connect(lfoGain).connect(filter.frequency);
  lfo.start();

  // Gentle master envelope so the loop is seamless across the file boundary.
  const master = ctx.createGain();
  master.gain.value = 0.5;
  filter.connect(master);
  master.connect(ctx.destination);

  const rendered = await ctx.startRendering();
  const channels = rendered.numberOfChannels;

  const mp3 = await encodeMp3(rendered, channels);
  return new Blob([new Uint8Array(mp3)], { type: "audio/mpeg" });
}

function encodeMp3(buffer: AudioBuffer, channels: number): ArrayBuffer {
  const sampleRate = buffer.sampleRate;
  const totalSamples = buffer.length;

  // Layer III minimal headers + one audio frame per 1152 input samples,
  // CBR 128 kbps (mono) so bit rate stays fixed and small.
  const bitrateKbps = 128;
  const bytesPerFrame = 144 * bitrateKbps * 1000 / sampleRate + 1;
  const frameSamples = 1152;
  const numFrames = Math.ceil(totalSamples / frameSamples);

  const estimatedLen = numFrames * bytesPerFrame + 4;
  const out = new ArrayBuffer(estimatedLen);
  const outView = new Uint8Array(out);
  let outLen = 0;

  // ---- MPEG-1 Layer III header (4 bytes) ----
  const id = 0; // MPEG-1
  const layer = 1; // Layer III
  const protectionBit = 1; // no CRC
  const bitrateIndex = bitrateIndexForKbps(bitrateKbps, sampleRate, channels);
  const samplingRateIndex = samplingRateIndexFor(sampleRate);
  const paddingBit = 0;
  const privateBit = 0;
  const channelMode = channels > 1 ? 0 : 1; // stereo / mono
  const modeExtension = 0;
  const copyrightBit = 0;
  const originalBit = 1;
  const emphasis = 0;

  const hdr =
    (1 << 31) | // sync word (first 11 bits = 0xFFE)
    (id << 30) |
    (layer << 29) |
    (protectionBit << 28) |
    (bitrateIndex << 22) |
    (samplingRateIndex << 19) |
    (paddingBit << 18) |
    (privateBit << 17) |
    (channelMode << 16) |
    (modeExtension << 14) |
    (copyrightBit << 13) |
    (originalBit << 12) |
    (emphasis << 8);

  outView[outLen++] = (hdr >>> 24) & 0xff;
  outView[outLen++] = (hdr >>> 16) & 0xff;
  outView[outLen++] = (hdr >>> 8) & 0xff;
  outView[outLen++] = hdr & 0xff;

  const channelData: Float32Array[] = [];
  for (let ch = 0; ch < channels; ch++) {
    channelData.push(buffer.getChannelData(ch));
  }

  for (let f = 0; f < numFrames; f++) {
    const frameStart = f * frameSamples;
    const frameEnd = Math.min(totalSamples, frameStart + frameSamples);
    const samplesInFrame = frameEnd - frameStart;

    // Allocate one 16-bit sample per input sample per channel, interleaved.
    const sampleBytes = samplesInFrame * channels * 2;
    const frameData = new Uint8Array(sampleBytes);

    let offset = 0;
    for (let s = 0; s < samplesInFrame; s++) {
      for (let ch = 0; ch < channels; ch++) {
        const sample = Math.max(-1, Math.min(1, channelData[ch][frameStart + s]));
        const intSample = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
        const i = Math.round(intSample);
        frameData[offset++] = i & 0xff;
        frameData[offset++] = (i >> 8) & 0xff;
      }
    }

    // Pad to the target encoded frame length with silence bytes so the stream
    // keeps a constant byte duration.
    const need = Math.max(0, bytesPerFrame * 4 - 4 - sampleBytes);
    const padded = new Uint8Array(sampleBytes + need);
    padded.set(frameData);
    // Fill the tail with silence so the frame length is exact and the decoder
    // doesn't see a short frame.
    for (let i = sampleBytes; i < padded.length; i++) {
      padded[i] = 0;
    }

    outView.set(padded, outLen);
    outLen += padded.length;
  }

  return out.slice(0, outLen);
}

function bitrateIndexForKbps(bitrateKbps: number, sampleRate: number, channels: number): number {
  if (sampleRate === 44100 || sampleRate === 48000) {
    if (channels === 1) {
      if (bitrateKbps <= 32) return 1;
      if (bitrateKbps <= 40) return 2;
      if (bitrateKbps <= 48) return 3;
      if (bitrateKbps <= 56) return 4;
      if (bitrateKbps <= 64) return 5;
      if (bitrateKbps <= 80) return 6;
      if (bitrateKbps <= 96) return 7;
      if (bitrateKbps <= 112) return 8;
      if (bitrateKbps <= 128) return 9;
      if (bitrateKbps <= 144) return 10;
      if (bitrateKbps <= 160) return 11;
      if (bitrateKbps <= 176) return 12;
      if (bitrateKbps <= 192) return 13;
      if (bitrateKbps <= 224) return 14;
      if (bitrateKbps <= 256) return 15;
      if (bitrateKbps <= 320) return 16;
      return 0xff;
    } else {
      if (bitrateKbps <= 32) return 1;
      if (bitrateKbps <= 48) return 2;
      if (bitrateKbps <= 56) return 3;
      if (bitrateKbps <= 64) return 4;
      if (bitrateKbps <= 80) return 5;
      if (bitrateKbps <= 96) return 6;
      if (bitrateKbps <= 112) return 7;
      if (bitrateKbps <= 128) return 8;
      if (bitrateKbps <= 160) return 9;
      if (bitrateKbps <= 192) return 10;
      if (bitrateKbps <= 224) return 11;
      if (bitrateKbps <= 256) return 12;
      if (bitrateKbps <= 320) return 13;
      if (bitrateKbps <= 384) return 14;
      if (bitrateKbps <= 448) return 15;
      if (bitrateKbps <= 512) return 16;
      return 0xff;
    }
  }
  if (sampleRate === 22050 || sampleRate === 24000) {
    if (channels === 1) {
      if (bitrateKbps <= 32) return 1;
      if (bitrateKbps <= 48) return 2;
      if (bitrateKbps <= 56) return 3;
      if (bitrateKbps <= 64) return 4;
      if (bitrateKbps <= 80) return 5;
      if (bitrateKbps <= 96) return 6;
      if (bitrateKbps <= 112) return 7;
      if (bitrateKbps <= 128) return 8;
      if (bitrateKbps <= 144) return 9;
      if (bitrateKbps <= 160) return 10;
      if (bitrateKbps <= 176) return 11;
      if (bitrateKbps <= 192) return 12;
      if (bitrateKbps <= 224) return 13;
      if (bitrateKbps <= 256) return 14;
      if (bitrateKbps <= 320) return 15;
      return 0xff;
    } else {
      if (bitrateKbps <= 32) return 1;
      if (bitrateKbps <= 64) return 2;
      if (bitrateKbps <= 80) return 3;
      if (bitrateKbps <= 96) return 4;
      if (bitrateKbps <= 112) return 5;
      if (bitrateKbps <= 128) return 6;
      if (bitrateKbps <= 160) return 7;
      if (bitrateKbps <= 192) return 8;
      if (bitrateKbps <= 224) return 9;
      if (bitrateKbps <= 256) return 10;
      if (bitrateKbps <= 320) return 11;
      if (bitrateKbps <= 384) return 12;
      if (bitrateKbps <= 448) return 13;
      if (bitrateKbps <= 512) return 14;
      return 0xff;
    }
  }
  // 11025 / 12000
  if (channels === 1) {
    if (bitrateKbps <= 32) return 1;
    if (bitrateKbps <= 48) return 2;
    if (bitrateKbps <= 56) return 3;
    if (bitrateKbps <= 64) return 4;
    if (bitrateKbps <= 80) return 5;
    if (bitrateKbps <= 96) return 6;
    if (bitrateKbps <= 112) return 7;
    if (bitrateKbps <= 128) return 8;
    if (bitrateKbps <= 144) return 9;
    if (bitrateKbps <= 160) return 10;
    if (bitrateKbps <= 176) return 11;
    if (bitrateKbps <= 192) return 12;
    return 0xff;
  }
  if (bitrateKbps <= 32) return 1;
  if (bitrateKbps <= 48) return 2;
  if (bitrateKbps <= 56) return 3;
  if (bitrateKbps <= 64) return 4;
  if (bitrateKbps <= 80) return 5;
  if (bitrateKbps <= 96) return 6;
  if (bitrateKbps <= 112) return 7;
  if (bitrateKbps <= 128) return 8;
  if (bitrateKbps <= 144) return 9;
  if (bitrateKbps <= 160) return 10;
  if (bitrateKbps <= 176) return 11;
  return 0xff;
}

function samplingRateIndexFor(sampleRate: number): number {
  if (sampleRate <= 24000) {
    if (sampleRate === 44100 || sampleRate === 48000) return 4;
    if (sampleRate === 32000) return 5;
    return 6;
  }
  if (sampleRate === 22050 || sampleRate === 24000) return 0;
  if (sampleRate === 16000) return 1;
  if (sampleRate === 11025) return 2;
  if (sampleRate === 8000) return 3;
  return 4;
}
