// Draws the app icon (a progress ring on green) as PNG, no dependencies.
import zlib from 'node:zlib';
import { writeFileSync } from 'node:fs';

function crc32(buf) {
  let c, crc = ~0;
  for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; }
  return ~crc >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function icon(size) {
  const raw = Buffer.alloc((size * 3 + 1) * size);
  const cx = size / 2, cy = size / 2, R = size * 0.27, T = size * 0.075;
  const mix = (a, b, t) => Math.round(a + (b - a) * t);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const g = (x + y) / (2 * size);
      let col = [mix(0x2a, 0x14, g), mix(0x93, 0x5e, g), mix(0x70, 0x47, g)];
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy, d = Math.hypot(dx, dy);
      const edge = Math.max(0, Math.min(1, T / 2 + 0.7 - Math.abs(d - R)));
      if (edge > 0) {
        let ang = Math.atan2(dx, -dy); if (ang < 0) ang += 2 * Math.PI;
        const filled = ang < 2 * Math.PI * 0.72;
        const a = edge * (filled ? 1 : 0.28);
        col = col.map((c) => mix(c, 255, a));
      }
      const i = y * (size * 3 + 1) + 1 + x * 3;
      raw[i] = col[0]; raw[i + 1] = col[1]; raw[i + 2] = col[2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
for (const s of [180, 512]) writeFileSync(new URL(`../docs/icon-${s}.png`, import.meta.url), icon(s));
console.log('icons written');
