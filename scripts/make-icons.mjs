// Generates every icon and splash image the app ships — no image library.
//
// The mark is a house with a coin badged over its corner — see the HOUSE/COIN
// constants below for the shapes that were tried and rejected first.
//
// Drawn with signed distance fields and 4×4 supersampling so it stays crisp at
// the ~48px the launcher actually renders.

import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
mkdirSync(OUT, { recursive: true });

const INK = [0x13, 0x27, 0x2c];
const SAFFRON = [0xd9, 0xa0, 0x3a];

// ── PNG encoding ───────────────────────────────────────────────────────────
const CRC = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = CRC[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** @param pixel (x,y) -> [r,g,b] */
function writePNG(file, w, h, pixel) {
  // Filter 2 (Up) makes identical rows encode as runs of zero, which matters a
  // lot for splash screens that are mostly flat background.
  const stride = w * 3;
  const raw = Buffer.alloc(h * (stride + 1));
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const row = Buffer.alloc(stride);
    for (let x = 0; x < w; x++) {
      const [r, g, b] = pixel(x, y);
      row[x * 3] = r; row[x * 3 + 1] = g; row[x * 3 + 2] = b;
    }
    const o = y * (stride + 1);
    raw[o] = 2;
    for (let i = 0; i < stride; i++) raw[o + 1 + i] = (row[i] - prev[i]) & 0xff;
    prev = row;
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 2;   // truecolour
  writeFileSync(file, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]));
}

// ── signed distance fields, in 0..1 space ──────────────────────────────────
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function sdRoundRect(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  const ax = Math.max(dx, 0), ay = Math.max(dy, 0);
  return Math.hypot(ax, ay) + Math.min(Math.max(dx, dy), 0) - r;
}

/** Signed distance to a closed polygon (negative inside). */
function sdPolygon(px, py, v) {
  const n = v.length;
  let d = (px - v[0][0]) ** 2 + (py - v[0][1]) ** 2;
  let s = 1;
  for (let i = 0, j = n - 1; i < n; j = i, i++) {
    const ex = v[j][0] - v[i][0], ey = v[j][1] - v[i][1];
    const wx = px - v[i][0], wy = py - v[i][1];
    const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey)));
    const bx = wx - ex * t, by = wy - ey * t;
    d = Math.min(d, bx * bx + by * by);
    const c1 = py >= v[i][1], c2 = py < v[j][1], c3 = ex * wy > ey * wx;
    if ((c1 && c2 && c3) || (!c1 && !c2 && !c3)) s = -s;
  }
  return s * Math.sqrt(d);
}

// A house with a coin badged over its corner.
//
// Earlier attempts and why each failed:
//   • balance scale        → reads as a courthouse
//   • ascending bars inside → reads as a wifi signal
//   • coin floating above   → reads as a head over shoulders
// Overlapping the coin onto the house, separated by a cut gap, keeps the two
// objects distinct and says "money" and "home" at once.
//
// Roof keeps a solid eave band — a plain pentagon reads as an up arrow small.
const HOUSE = [
  [0.500, 0.085],
  [0.905, 0.405],
  [0.905, 0.483],
  [0.808, 0.483],
  [0.808, 0.905],
  [0.192, 0.905],
  [0.192, 0.483],
  [0.095, 0.483],
  [0.095, 0.405],
];

// A ring, not a disc: a filled circle at this size reads as a dot.
// `gap` is cut out of the house so the coin reads as sitting in front of it.
const COIN = { cx: 0.752, cy: 0.758, outer: 0.172, inner: 0.072, gap: 0.216 };

/**
 * The mark, as a signed distance over 0..1. `s` scales it about the centre so
 * the maskable variant can shrink into Android's safe zone.
 */
function markDistance(x, y, s = 1) {
  const px = (x - 0.5) / s + 0.5;
  const py = (y - 0.5) / s + 0.5;

  const house = sdPolygon(px, py, HOUSE) - 0.022;   // soften every corner at once
  const dc = Math.hypot(px - COIN.cx, py - COIN.cy);

  const mid = (COIN.outer + COIN.inner) / 2;
  const half = (COIN.outer - COIN.inner) / 2;
  const coin = Math.abs(dc - mid) - half;

  // Punch the gap disc out of the house, then lay the coin ring on top.
  const gap = dc - COIN.gap;
  return Math.min(Math.max(house, -gap), coin) * s;
}

/** 4×4 supersampled coverage of the mark at pixel (x,y) of an n×n grid. */
function coverage(x, y, n, s) {
  let hit = 0;
  for (let sy = 0; sy < 4; sy++) {
    for (let sx = 0; sx < 4; sx++) {
      const u = (x + (sx + 0.5) / 4) / n;
      const v = (y + (sy + 0.5) / 4) / n;
      if (markDistance(u, v, s) <= 0) hit++;
    }
  }
  return hit / 16;
}

const mix = (a, b, t) => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

// ── square icons ───────────────────────────────────────────────────────────
function icon(size, { scale = 1 } = {}) {
  // Full-bleed ink: both Android and iOS round the corners themselves, and a
  // pre-rounded icon shows pale corners once they do.
  return (x, y) => {
    const c = coverage(x, y, size, scale);
    return c > 0 ? mix(INK, SAFFRON, c) : INK;
  };
}

const ICONS = [
  ["icon-192.png", 192, { scale: 0.84 }],
  ["icon-512.png", 512, { scale: 0.84 }],
  // Android masks to a circle and crops ~20% — keep the mark well inside.
  ["icon-maskable-512.png", 512, { scale: 0.58 }],
  // iOS ignores the manifest and uses this one for the home screen.
  ["apple-touch-icon.png", 180, { scale: 0.8 }],
];

for (const [name, size, opts] of ICONS) {
  writePNG(join(OUT, name), size, size, icon(size, opts));
  console.log(`icon   ${name} (${size}×${size})`);
}

// ── iOS splash screens ─────────────────────────────────────────────────────
// Android builds its splash from the manifest (background_color + icon); iOS
// only shows one if an explicit startup image matches the device exactly.
const SPLASH = [
  [1290, 2796], [1179, 2556], [1284, 2778], [1170, 2532],
  [1242, 2688], [1125, 2436], [828, 1792], [1242, 2208],
  [750, 1334], [2048, 2732], [1668, 2388], [1620, 2160], [1536, 2048],
];

for (const [w, h] of SPLASH) {
  const n = Math.min(w, h);
  const m = Math.round(n * 0.34);
  const left = Math.round((w - m) / 2);
  const top = Math.round((h - m) / 2);
  writePNG(join(OUT, `splash-${w}x${h}.png`), w, h, (x, y) => {
    if (x < left || x >= left + m || y < top || y >= top + m) return INK;
    const c = coverage(x - left, y - top, m, 0.84);
    return c > 0 ? mix(INK, SAFFRON, c) : INK;
  });
  console.log(`splash splash-${w}x${h}.png`);
}

// ── vector mark ────────────────────────────────────────────────────────────
// Derived from the very same constants as the raster icons, so the favicon and
// the CSS mask can never drift from the app icon. evenodd punches the bars
// through the house in a single path.
const p = (n) => +(n * 100).toFixed(2);

/** A circle as two arcs, so evenodd can nest one inside another. */
const circlePath = (cx, cy, r) =>
  `M${p(cx - r)} ${p(cy)}a${p(r)} ${p(r)} 0 1 0 ${p(r * 2)} 0` +
  `a${p(r)} ${p(r)} 0 1 0 ${p(-r * 2)} 0Z`;

// evenodd nesting: house ∪ coin-outer, minus gap, minus coin-inner. The gap
// ring and the coin's outer edge overlap, so order matters — gap first.
const MARK_PATH = [
  "M" + HOUSE.map(([x, y]) => `${p(x)} ${p(y)}`).join("L") + "Z",
  circlePath(COIN.cx, COIN.cy, COIN.gap),
  circlePath(COIN.cx, COIN.cy, COIN.outer),
  circlePath(COIN.cx, COIN.cy, COIN.inner),
].join(" ");

// Standalone mark: black on transparent, used as a CSS mask so it inherits
// whatever colour the theme is currently using.
writeFileSync(join(OUT, "mark.svg"),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">` +
  `<path d="${MARK_PATH}" fill="#000" fill-rule="evenodd"/></svg>\n`);
console.log("mark   mark.svg");

writeFileSync(join(OUT, "favicon.svg"),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" role="img" aria-label="ميزانية البيت">\n` +
  `  <rect width="100" height="100" rx="22" fill="#13272C"/>\n` +
  `  <path d="${MARK_PATH}" fill="#D9A03A" fill-rule="evenodd"/>\n</svg>\n`);
console.log("favicon favicon.svg");
