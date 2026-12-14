// The header and marketplace use this same PNG, rasterized from the 64-unit check and echoes.
import { crc32, deflateSync } from 'node:zlib';
import { mkdir, writeFile } from 'node:fs/promises';
const size = 192,
  scale = size / 64;
const lines = Buffer.alloc((size * 4 + 1) * size);
function cubic(a, b, c, d) {
  return Array.from({ length: 33 }, (_, i) => {
    const t = i / 32,
      u = 1 - t;
    return a.map(
      (v, j) => u ** 3 * v + 3 * u * u * t * b[j] + 3 * u * t * t * c[j] + t ** 3 * d[j],
    );
  });
}
function stroke(points, width) {
  const segments = points.slice(1).map(([x, y], i) => {
    const [a, b] = points[i],
      dx = x - a,
      dy = y - b;
    return { a, b, dx, dy, m: dx * dx + dy * dy };
  });
  return (x, y) => {
    let min = Infinity;
    for (const { a, b, dx, dy, m } of segments) {
      const u = x - a,
        v = y - b,
        t = clamp((u * dx + v * dy) / m);
      min = Math.min(min, (u - t * dx) ** 2 + (v - t * dy) ** 2);
    }
    return clamp(0.5 + (width / 2 - Math.sqrt(min)) * scale);
  };
}
const clamp = (n) => Math.max(0, Math.min(1, n));
const check = stroke(
  [
    [13, 33.3],
    [23.4, 43.7],
    [36.5, 28],
  ],
  6.6,
);
const inner = stroke(cubic([35.4, 19.4], [41.3, 19.4], [45.8, 24], [45.8, 29.9]), 4.6);
const outer = stroke(cubic([35, 10.7], [46, 10.7], [54.6, 19.2], [54.6, 30.2]), 4.6);
const mix = (a, b, t) => a + (b - a) * t;
for (let j = 0; j < size; j++)
  for (let i = 0; i < size; i++) {
    const x = (i + 0.5) / scale,
      y = (j + 0.5) / scale;
    const distance = (n) => Math.max(0, Math.abs(n - 32) - 15.5);
    const alpha = clamp(0.5 + (16.5 - Math.hypot(distance(x), distance(y))) * scale);
    const t = clamp((0.7 * x + y) / (64 * 1.49));
    const mark = check(x + 1.6, y - 3.3);
    const echo = Math.max(inner(x + 1.6, y - 3.3), outer(x + 1.6, y - 3.3));
    const pos = j * (size * 4 + 1) + 1 + i * 4;
    for (let ch = 0; ch < 3; ch++) {
      const base = mix([20, 79, 77][ch], [11, 48, 47][ch], t);
      lines[pos + ch] = Math.round(
        mix(mix(base, [243, 255, 249][ch], mark), [116, 230, 189][ch], echo),
      );
    }
    lines[pos + 3] = Math.round(255 * alpha);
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
