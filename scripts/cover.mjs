// -----------------------------------------------------------------------------
// Generates cover.png (800×534, the store size): a teal gradient, a small
// house linked by a dotted line to a phone that shows a notification banner,
// and a padlock (the optional end-to-end protection). Plain Node (zlib), no
// dependency, no Simplepush logo.
// Run: npm run cover
// -----------------------------------------------------------------------------
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const WIDTH = 800;
const HEIGHT = 534;

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) {
    c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * Math.min(1, Math.max(0, t))));
/** Antialiased coverage of a signed distance (negative inside). */
const inside = (distance) => Math.min(1, Math.max(0, 0.5 - distance));

/** Signed distance to a rounded rectangle centred on (cx, cy). */
function roundRect(x, y, cx, cy, halfW, halfH, radius) {
  const qx = Math.abs(x - cx) - halfW + radius;
  const qy = Math.abs(y - cy) - halfH + radius;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

/** Distance to the segment (ax, ay)-(bx, by). */
function segment(x, y, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

const DARK = [10, 30, 36];
const LIGHT = [20, 92, 100];
const PHONE = [26, 32, 40];
const SCREEN = [225, 240, 242];
const BANNER = [255, 255, 255];
const ACCENT = [0, 170, 160];
const TEXT = [120, 140, 150];
const LINK = [160, 230, 220];
const LOCK = [255, 200, 80];

function pixel(x, y) {
  let color = mix(DARK, LIGHT, (x / WIDTH) * 0.6 + (y / HEIGHT) * 0.4);
  // A small house, left.
  const roof = segment(x, y, 110, 300, 170, 245) - 7;
  const roof2 = segment(x, y, 170, 245, 230, 300) - 7;
  color = mix(color, LINK, Math.max(inside(roof), inside(roof2)));
  color = mix(color, LINK, inside(roundRect(x, y, 170, 335, 48, 40, 6)));
  color = mix(color, LIGHT, inside(roundRect(x, y, 170, 350, 14, 25, 3)));
  // A dotted link to the phone.
  const link = segment(x, y, 250, 300, 440, 270);
  const along = Math.hypot(x - 250, y - 300) % 24;
  color = mix(color, LINK, inside(link - 3) * (along < 13 ? 0.9 : 0));
  // The phone, with its shadow, its screen and a notification banner.
  const phone = roundRect(x, y, 580, 267, 120, 220, 34);
  color = mix(color, [0, 0, 0], inside(phone - 12) * 0.3);
  color = mix(color, PHONE, inside(phone));
  color = mix(color, SCREEN, inside(roundRect(x, y, 580, 275, 104, 196, 24)));
  const banner = roundRect(x, y, 580, 170, 92, 46, 16);
  color = mix(color, [0, 0, 0], inside(banner - 6) * 0.12);
  color = mix(color, BANNER, inside(banner));
  color = mix(color, ACCENT, inside(roundRect(x, y, 515, 170, 20, 20, 7)));
  for (const [i, w] of [
    [0, 52],
    [1, 38],
  ]) {
    color = mix(color, TEXT, inside(roundRect(x, y, 548 + w, 156 + i * 28, w, 7, 7)));
  }
  // The padlock, bottom of the screen.
  const shackle = Math.abs(Math.hypot(x - 580, y - 330) - 26) - 6;
  color = mix(color, LOCK, inside(y < 340 ? shackle : 99));
  color = mix(color, LOCK, inside(roundRect(x, y, 580, 370, 44, 34, 8)));
  color = mix(color, PHONE, inside(Math.hypot(x - 580, y - 365) - 8));
  color = mix(color, PHONE, inside(roundRect(x, y, 580, 382, 3, 12, 2)));
  return color;
}
const raw = Buffer.alloc((WIDTH * 3 + 1) * HEIGHT);
for (let y = 0; y < HEIGHT; y += 1) {
  const row = y * (WIDTH * 3 + 1);
  raw[row] = 0;
  for (let x = 0; x < WIDTH; x += 1) {
    const [r, g, b] = pixel(x, y);
    raw.set([r, g, b], row + 1 + x * 3);
  }
}

const header = Buffer.alloc(13);
header.writeUInt32BE(WIDTH, 0);
header.writeUInt32BE(HEIGHT, 4);
header[8] = 8; // bit depth
header[9] = 2; // RGB
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
writeFileSync(new URL('../cover.png', import.meta.url), png);
console.log(`cover.png: ${WIDTH}×${HEIGHT}, ${png.length} bytes`);
