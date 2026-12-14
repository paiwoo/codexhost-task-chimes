import { SAMPLE_RATE, MAX_SAMPLES } from '../shared/options.mjs';

// Decode local PCM WAV in the settings view. No paths, file names or metadata leave it.
export function convertWav(buffer) {
  const fail = () => {
    throw new RangeError('wav');
  };
  if (buffer.byteLength > 4 * 1024 * 1024 || buffer.byteLength < 44) fail();
  const view = new DataView(buffer);
  const u16 = (offset) => view.getUint16(offset, true),
    u32 = (offset) => view.getUint32(offset, true);
  if (
    view.getUint32(0) !== 0x52494646 ||
    view.getUint32(8) !== 0x57415645 ||
    u32(4) + 8 > buffer.byteLength
  )
    fail();
  let fmt, data, length;
  for (let i = 12; i + 8 <= u32(4) + 8;) {
    const id = view.getUint32(i),
      size = u32(i + 4),
      start = i + 8;
    if (start + size > u32(4) + 8) fail();
    if (id === 0x666d7420 && size >= 16) fmt = start;
    if (id === 0x64617461) {
      data = start;
      length = size;
    }
    i = start + size + (size % 2);
  }
  if (!fmt || !data || !length || u16(fmt) !== 1) fail();
  const channels = u16(fmt + 2),
    rate = u32(fmt + 4),
    bytes = u16(fmt + 14) / 8,
    step = channels * bytes;
  if (
    ![1, 2].includes(channels) ||
    ![1, 2, 3, 4].includes(bytes) ||
    rate < 8000 ||
    rate > 96000 ||
    u16(fmt + 12) !== step ||
    length % step
  )
    fail();
  const frames = length / step;
  if (frames > 3 * rate || frames < 0.05 * rate) fail();
  const mono = new Float32Array(frames);
  for (let i = 0, p = data; i < frames; i++) {
    for (let c = 0; c < channels; c++, p += bytes) {
      let value;
      if (bytes === 1) value = (view.getUint8(p) - 128) * 256;
      if (bytes === 2) value = view.getInt16(p, true);
      if (bytes === 3) value = view.getInt16(p + 1, true);
      if (bytes === 4) value = view.getInt32(p, true) >> 16;
      mono[i] += value / channels;
    }
  }
  const samples = Math.min(MAX_SAMPLES, Math.ceil((frames * SAMPLE_RATE) / rate));
  const pcm = new Uint8Array(samples * 2);
  const out = new DataView(pcm.buffer);
  let peak = 0;
  for (let i = 0; i < samples; i++) {
    const left = (i * rate) / SAMPLE_RATE,
      right = Math.min(frames, ((i + 1) * rate) / SAMPLE_RATE);
    let sum = 0;
    for (let j = Math.floor(left); j < right; j++)
      sum += mono[j] * (Math.min(j + 1, right) - Math.max(j, left));
    const value = Math.round(sum / (right - left));
    peak = Math.max(peak, Math.abs(value));
    out.setInt16(2 * i, value, true);
  }
  if (peak <= 8) fail();
  let binary = '';
  for (let i = 0; i < pcm.length; i += 8192) binary += String.fromCharCode(...pcm.subarray(i, i + 8192));
  return btoa(binary);
}
