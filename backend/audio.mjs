import { SAMPLE_RATE as RATE, MAX_SAMPLES } from '../shared/options.mjs';

// Original, offline chimes. Time in seconds, pitch in Hz, decay, level.
const scores = {
  bloom: [
    [0, 587.33, 0.48, 0.75],
    [0.125, 880, 0.58, 0.82],
    [0.265, 1174.66, 0.68, 0.58],
  ],
  wood: [
    [0, 440, 0.33, 0.95],
    [0.21, 329.63, 0.43, 0.89],
    [0.44, 293.66, 0.42, 0.6],
  ],
  glass: [
    [0, 987.77, 0.45, 0.72],
    [0.27, 987.77, 0.52, 0.78],
  ],
  echo: [
    [0, 659.25, 0.46, 0.78],
    [0.2, 830.61, 0.55, 0.84],
  ],
  drop: [[0, 783.99, 0.55, 0.95]],
};

function synth(name) {
  const notes = Object.hasOwn(scores, name) ? scores[name] : scores.bloom;
  const out = new Float32Array(Math.ceil(Math.max(...notes.map(([t, , d]) => t + d)) * RATE));
  for (const [offset, hz, duration, level] of notes) {
    const start = Math.round(offset * RATE);
    for (let j = 0; j < duration * RATE && start + j < out.length; j++) {
      const t = j / RATE,
        phase = 2 * Math.PI * hz * t;
      const envelope = Math.min(1, t / 0.009, (duration - t) / 0.08) * Math.exp((-4.35 * t) / duration);
      const overtone = name === 'wood' ? 0.33 * Math.sin(phase * 2) : 0.12 * Math.sin(phase * 2.003);
      out[start + j] +=
        level * envelope * (Math.sin(phase) + overtone * Math.exp(-11 * t) + 0.035 * Math.sin(3 * phase));
    }
  }
  return out;
}

export function decodeClip(encoded) {
  if (typeof encoded !== 'string' || encoded.length > Math.ceil((MAX_SAMPLES * 2) / 3) * 4) return null;
  const bytes = Buffer.from(encoded, 'base64');
  if (
    bytes.length % 2 ||
    bytes.length < RATE / 10 ||
    bytes.length > MAX_SAMPLES * 2 ||
    bytes.toString('base64') !== encoded
  )
    return null;
  for (let i = 0; i < bytes.length; i += 2) if (Math.abs(bytes.readInt16LE(i)) > 8) return bytes;
  return null;
}

export function renderWav(name, volume, clip) {
  const custom = name === 'custom' && clip;
  const samples = custom
    ? Float32Array.from({ length: clip.length / 2 }, (_, i) => clip.readInt16LE(2 * i) / 32768)
    : synth(name);
  // A short silent lead-in gives sleeping output devices time to wake.
  const lead = Math.floor(RATE * 0.18),
    count = samples.length + lead + Math.floor(RATE * 0.04);
  const wav = Buffer.alloc(44 + count * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(count * 2, 40);
  const gain = (Math.max(0, Math.min(100, volume)) / 100) * 0.64;
  for (let i = 0; i < samples.length; i++) {
    const fade = custom ? Math.min(1, i / 100, (samples.length - 1 - i) / 100) : 1;
    wav.writeInt16LE(
      Math.round(32767 * Math.max(-1, Math.min(1, samples[i] * gain * fade))),
      44 + 2 * (i + lead),
    );
  }
  return wav;
}
