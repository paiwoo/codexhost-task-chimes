// Rasterize the same five round bars used in the settings header.
import { crc32, deflateSync } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
const size = 192,
  lines = Buffer.alloc((size * 4 + 1) * size);
for (let y = 0; y < size; y++)
  for (let x = 0; x < size; x++) {
    const u = Math.abs(x - 95.5),
      v = Math.abs(y - 95.5);
    const circle = (dx, dy, r) => Math.min(1, Math.max(0, r + 0.5 - Math.hypot(dx, dy)));
    const edge = circle(Math.max(0, u - 44), Math.max(0, v - 44), 52);
    const bar = Math.min(2, Math.round(u / 29));
    const signal = circle(u - bar * 29, Math.max(0, v - [54, 34, 12][bar]), 9.2);
    const pos = y * (4 * size + 1) + 1 + x * 4;
    const t = (x + y) / 382;
    const bg = [3, 136 - 58 * t, 117 - 42 * t];
    for (let ch = 0; ch < 3; ch++)
      lines[pos + ch] = Math.round(bg[ch] * (1 - signal) + [195, 255, 231][ch] * signal);
    lines[pos + 3] = Math.round(255 * edge);
  }
function number(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
function chunk(id, data) {
  const block = Buffer.concat([Buffer.from(id), data]);
  return Buffer.concat([number(data.length), block, number(crc32(block))]);
}
const header = Buffer.concat([number(size), number(size), Buffer.from([8, 6, 0, 0, 0])]);
await mkdir(new URL('../assets/', import.meta.url), { recursive: true });
await writeFile(
  new URL('../assets/icon.png', import.meta.url),
  Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(lines)),
    chunk('IEND', Buffer.alloc(0)),
  ]),
);
