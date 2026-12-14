import { readFileSync } from 'node:fs';
import { DEFAULTS, EVENTS, STYLES, SAMPLE_RATE as RATE, MAX_SAMPLES } from '../shared/options.mjs';

// The Host accepts JSON resources. Read only the bundled, fixed-format PCM once at activation.
const bank = JSON.parse(readFileSync(new URL('./sounds.json', import.meta.url), 'utf8'));
if (bank.format !== 'pcm_s16le' || bank.rate !== RATE || bank.channels !== 1)
  throw new Error('Unsupported sound bank format');
const sounds = new Map();
for (const style of STYLES) {
  const palette = new Map();
  for (const kind of EVENTS) {
    const pcm = decodeClip(bank[style]?.[kind]);
    if (!pcm) throw new Error(`Invalid bundled sound: ${style}/${kind}`);
    palette.set(kind, pcm);
  }
  sounds.set(style, palette);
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

export function renderWav(name, volume, clip, style = DEFAULTS.style) {
  const pcm = name === 'custom' ? clip : sounds.get(style)?.get(name);
  if (!pcm) throw new Error('Unknown sound');
  const frames = pcm.length / 2;
  // A short silent lead-in gives sleeping output devices time to wake.
  const lead = Math.floor(RATE * 0.18),
    count = frames + lead + Math.floor(RATE * 0.04);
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
  for (let i = 0; i < frames; i++) {
    const fade = Math.min(1, i / 100, (frames - 1 - i) / 100);
    const sample = pcm.readInt16LE(i * 2) / 32768;
    wav.writeInt16LE(
      Math.round(32767 * Math.max(-1, Math.min(1, sample * gain * fade))),
      44 + 2 * (i + lead),
    );
  }
  return wav;
}
