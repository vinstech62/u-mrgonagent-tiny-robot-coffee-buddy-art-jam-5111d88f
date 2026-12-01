// Tiny Robot Coffee Buddy — draws one square PNG (1024x1024) of a cute tiny
// robot buddy holding a steaming cup of coffee. Zero dependencies, no network.
// The PNG is encoded by hand from a pixel buffer (node:zlib + node:fs).
// Fully deterministic: every coordinate is a fixed constant, no Date, no
// Math.random — two runs produce byte-identical files.
//
// Run:  node main.ts        -> writes /output/entry.png
import { writeFileSync, mkdirSync } from "node:fs";
import { deflateSync } from "node:zlib";

const W = 1024;
const H = 1024;
const buf = new Uint8ClampedArray(W * H * 4);

// ---------------------------------------------------------------- palette
const INK = [107, 66, 38] as const; // warm dark brown outline
const CREAM = [255, 246, 230] as const; // robot body
const PEACH = [255, 231, 196] as const; // belly panel
const CORAL = [232, 122, 93] as const; // accents / cup band
const TEAL = [87, 163, 155] as const; // feet / ear caps
const GOLD = [242, 183, 73] as const; // sparkles / antenna glow
const DARK = [51, 46, 42] as const; // eyes / mouth
const BLUSH = [255, 158, 142] as const;
const COFFEE = [94, 58, 34] as const;
const STEAM = [185, 141, 104] as const;
const WHITE = [255, 253, 246] as const;
const PINK = [255, 143, 163] as const; // tongue
const BEAN = [138, 90, 51] as const;

type RGB = readonly [number, number, number];

// ---------------------------------------------------------------- pixels
function px(x: number, y: number, c: RGB, a: number): void {
  if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
  const i = (y * W + x) * 4;
  if (a >= 1) {
    buf[i] = c[0];
    buf[i + 1] = c[1];
    buf[i + 2] = c[2];
    buf[i + 3] = 255;
  } else {
    const ia = 1 - a;
    buf[i] = c[0] * a + buf[i] * ia;
    buf[i + 1] = c[1] * a + buf[i + 1] * ia;
    buf[i + 2] = c[2] * a + buf[i + 2] * ia;
    buf[i + 3] = 255;
  }
}

// 2x2 supersampled fill: inside(x,y) is tested at 4 sub-pixel offsets.
const SS: ReadonlyArray<readonly [number, number]> = [
  [0.25, 0.25],
  [0.75, 0.25],
  [0.25, 0.75],
  [0.75, 0.75],
];

function fillTest(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  inside: (x: number, y: number) => boolean,
  c: RGB,
  alpha = 1,
): void {
  const ix0 = Math.max(0, Math.floor(x0));
  const iy0 = Math.max(0, Math.floor(y0));
  const ix1 = Math.min(W - 1, Math.ceil(x1));
  const iy1 = Math.min(H - 1, Math.ceil(y1));
  for (let y = iy0; y <= iy1; y++) {
    for (let x = ix0; x <= ix1; x++) {
      let n = 0;
      for (const [dx, dy] of SS) if (inside(x + dx, y + dy)) n++;
      if (n) px(x, y, c, (alpha * n) / 4);
    }
  }
}

function circle(cx: number, cy: number, r: number, c: RGB, alpha = 1): void {
  fillTest(cx - r, cy - r, cx + r, cy + r, (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    return dx * dx + dy * dy <= r * r;
  }, c, alpha);
}

function ellipse(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  c: RGB,
  alpha = 1,
): void {
  fillTest(cx - rx, cy - ry, cx + rx, cy + ry, (x, y) => {
    const dx = (x - cx) / rx;
    const dy = (y - cy) / ry;
    return dx * dx + dy * dy <= 1;
  }, c, alpha);
}

function roundRect(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  c: RGB,
  alpha = 1,
): void {
  const cx = x + w / 2;
  const cy = y + h / 2;
  const hw = w / 2;
  const hh = h / 2;
  fillTest(x, y, x + w, y + h, (px_, py_) => {
    const ax = Math.abs(px_ - cx);
    const ay = Math.abs(py_ - cy);
    if (ax > hw || ay > hh) return false;
    const dx = Math.max(ax - (hw - r), 0);
    const dy = Math.max(ay - (hh - r), 0);
    return dx * dx + dy * dy <= r * r;
  }, c, alpha);
}

function polygon(points: ReadonlyArray<readonly [number, number]>, c: RGB, alpha = 1): void {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of points) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  fillTest(x0, y0, x1, y1, (x, y) => {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [xi, yi] = points[i];
      const [xj, yj] = points[j];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
        inside = !inside;
      }
    }
    return inside;
  }, c, alpha);
}

function distToSeg(
  x: number,
  y: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((x - x1) * dx + (y - y1) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const px_ = x1 + t * dx;
  const py_ = y1 + t * dy;
  return Math.hypot(x - px_, y - py_);
}

function segment(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  w: number,
  c: RGB,
  alpha = 1,
): void {
  const r = w / 2;
  fillTest(
    Math.min(x1, x2) - r,
    Math.min(y1, y2) - r,
    Math.max(x1, x2) + r,
    Math.max(y1, y2) + r,
    (x, y) => distToSeg(x, y, x1, y1, x2, y2) <= r,
    c,
    alpha,
  );
}

function polyline(
  points: ReadonlyArray<readonly [number, number]>,
  w: number,
  c: RGB,
  alpha = 1,
): void {
  for (let i = 0; i + 1 < points.length; i++) {
    segment(points[i][0], points[i][1], points[i + 1][0], points[i + 1][1], w, c, alpha);
  }
}

// Stroked arc: sampled as a polyline of short segments.
function arc(
  cx: number,
  cy: number,
  r: number,
  a0: number,
  a1: number,
  w: number,
  c: RGB,
  alpha = 1,
): void {
  const pts: Array<readonly [number, number]> = [];
  const steps = 48;
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  polyline(pts, w, c, alpha);
}

// Heart centred at (cx, cy), roughly `size` wide.
function heart(cx: number, cy: number, size: number, c: RGB, alpha = 1): void {
  const pts: Array<readonly [number, number]> = [];
  const s = size / 32;
  for (let i = 0; i <= 48; i++) {
    const t = (i / 48) * Math.PI * 2;
    const hx = 16 * Math.pow(Math.sin(t), 3);
    const hy =
      13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t);
    pts.push([cx + hx * s, cy - hy * s]);
  }
  polygon(pts, c, alpha);
}

// Four-point sparkle.
function sparkle(cx: number, cy: number, size: number, c: RGB, alpha = 1): void {
  const pts: Array<readonly [number, number]> = [];
  const outer = size;
  const inner = size * 0.28;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 - Math.PI / 2;
    const r = i % 2 === 0 ? outer : inner;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  polygon(pts, c, alpha);
}

// Coffee bean: ellipse + curved centre crease, rotated by `rot` radians.
function bean(cx: number, cy: number, rx: number, ry: number, rot: number): void {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const rotPt = (x: number, y: number): readonly [number, number] => [
    cx + x * cos - y * sin,
    cy + x * sin + y * cos,
  ];
  // Ellipse via many points on its rim.
  const rim: Array<readonly [number, number]> = [];
  for (let i = 0; i <= 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    rim.push(rotPt(rx * Math.cos(a), ry * Math.sin(a)));
  }
  polygon(rim, BEAN, 0.9);
  // Crease: gentle S-curve down the middle.
  const crease: Array<readonly [number, number]> = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    crease.push(rotPt(10 * Math.sin(t * Math.PI * 1.6), -ry * 0.8 + 2 * ry * 0.8 * t));
  }
  polyline(crease, 6, [255, 236, 205], 0.9);
}

// ---------------------------------------------------------------- background
function background(): void {
  // Warm radial gradient: cream centre -> golden edge.
  const cx = 512;
  const cy = 470;
  const inner: RGB = [255, 248, 235];
  const outer: RGB = [242, 221, 187];
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x - cx, y - cy) / 760;
      const t = Math.min(1, Math.max(0, d));
      const i = (y * W + x) * 4;
      buf[i] = inner[0] + (outer[0] - inner[0]) * t;
      buf[i + 1] = inner[1] + (outer[1] - inner[1]) * t;
      buf[i + 2] = inner[2] + (outer[2] - inner[2]) * t;
      buf[i + 3] = 255;
    }
  }
  // Faint warm sun-glow behind the robot.
  circle(512, 470, 330, [255, 226, 170], 0.22);
  circle(512, 470, 260, [255, 232, 190], 0.2);
}

function decorBehind(): void {
  heart(150, 210, 52, CORAL, 0.9);
  heart(872, 200, 40, CORAL, 0.85);
  sparkle(880, 640, 22, GOLD, 0.95);
  sparkle(140, 640, 18, GOLD, 0.95);
  sparkle(640, 168, 15, GOLD, 0.9);
  sparkle(836, 398, 14, GOLD, 0.9);
  bean(880, 800, 26, 34, 0.5);
  bean(148, 792, 24, 32, -0.45);
  // Tiny confetti dots.
  circle(240, 150, 6, GOLD, 0.6);
  circle(790, 118, 5, CORAL, 0.55);
  circle(920, 420, 6, GOLD, 0.55);
  circle(108, 420, 5, CORAL, 0.55);
  circle(300, 908, 5, GOLD, 0.5);
  circle(742, 912, 6, CORAL, 0.5);
}

// ---------------------------------------------------------------- the robot
function drawRobot(): void {
  // Soft ground shadow.
  ellipse(512, 852, 250, 38, [122, 74, 43], 0.16);
  ellipse(512, 850, 190, 28, [122, 74, 43], 0.1);

  // ---- waving arm (viewer's left), drawn before the body so its root hides.
  segment(392, 600, 272, 452, 46, INK);
  segment(392, 600, 272, 452, 36, CREAM);
  circle(258, 432, 42, INK);
  circle(258, 432, 36, CREAM);
  // Three little fingers on the waving hand.
  circle(230, 398, 15, INK);
  circle(230, 398, 12, CREAM);
  circle(258, 384, 15, INK);
  circle(258, 384, 12, CREAM);
  circle(286, 398, 15, INK);
  circle(286, 398, 12, CREAM);
  // (no motion ticks: they read as stray marks at small size)

  // ---- feet
  roundRect(409, 776, 104, 64, 26, INK);
  roundRect(415, 782, 92, 52, 22, TEAL);
  roundRect(511, 776, 104, 64, 26, INK);
  roundRect(517, 782, 92, 52, 22, TEAL);

  // ---- body
  roundRect(366, 464, 292, 342, 70, INK);
  roundRect(372, 470, 280, 330, 64, CREAM);
  // Belly panel with a little heart.
  roundRect(424, 566, 176, 168, 44, PEACH);
  heart(512, 650, 58, CORAL, 0.95);
  // Soft top-light + bottom shade on the body.
  ellipse(440, 512, 62, 24, [255, 255, 255], 0.35);
  ellipse(512, 782, 110, 20, [240, 217, 176], 0.5);

  // ---- antenna (stem behind the head's top edge)
  segment(512, 252, 512, 168, 10, INK);
  circle(512, 146, 34, [255, 196, 107], 0.35);
  circle(512, 146, 26, [255, 196, 107], 0.35);
  circle(512, 146, 24, INK);
  circle(512, 146, 19, GOLD);
  circle(505, 138, 6, [255, 255, 255], 0.9);

  // ---- head
  roundRect(342, 234, 340, 252, 88, INK);
  roundRect(348, 240, 328, 240, 82, CREAM);
  ellipse(430, 272, 70, 22, [255, 255, 255], 0.3);

  // ---- ear caps
  circle(346, 362, 32, INK);
  circle(346, 362, 27, TEAL);
  circle(346, 362, 9, INK);
  circle(678, 362, 32, INK);
  circle(678, 362, 27, TEAL);
  circle(678, 362, 9, INK);

  // ---- face: big eyes with highlights, blush, open smile
  circle(442, 368, 50, DARK);
  circle(582, 368, 50, DARK);
  circle(426, 348, 15, [255, 255, 255], 0.95);
  circle(566, 348, 15, [255, 255, 255], 0.95);
  circle(456, 386, 7, [255, 255, 255], 0.9);
  circle(596, 386, 7, [255, 255, 255], 0.9);
  ellipse(392, 436, 30, 17, BLUSH, 0.7);
  ellipse(632, 436, 30, 17, BLUSH, 0.7);
  // Open happy smile: lower-half ellipse + pink tongue.
  const mouth: Array<readonly [number, number]> = [];
  for (let i = 0; i <= 32; i++) {
    const t = (i / 32) * Math.PI;
    mouth.push([512 + 30 * Math.cos(t), 424 + 22 * Math.sin(t)]);
  }
  polygon(mouth, DARK);
  const tongue: Array<readonly [number, number]> = [];
  for (let i = 0; i <= 24; i++) {
    const t = (i / 24) * Math.PI;
    tongue.push([512 + 17 * Math.cos(t), 436 + 11 * Math.sin(t)]);
  }
  polygon(tongue, PINK);

  // ---- arm holding the cup (viewer's right)
  segment(640, 610, 700, 552, 46, INK);
  segment(640, 610, 700, 552, 36, CREAM);

  // ---- coffee cup, held up near the face
  // Handle first (behind the cup body edge).
  arc(782, 528, 26, -1.2, 1.2, 15, INK);
  arc(782, 528, 26, -1.2, 1.2, 8, CREAM);
  roundRect(659, 465, 126, 128, 27, INK);
  roundRect(664, 470, 116, 118, 22, WHITE);
  // Coffee surface.
  ellipse(722, 486, 50, 12, COFFEE);
  // Coral band with a tiny heart.
  roundRect(668, 516, 108, 30, 12, CORAL);
  heart(722, 531, 20, [255, 255, 255], 0.95);
  // Gripping hand over the cup's left edge.
  circle(676, 548, 33, INK);
  circle(676, 548, 28, CREAM);
  circle(660, 548, 14, INK);
  circle(660, 548, 11, CREAM);

  // ---- steam curls above the cup
  const steam1: Array<readonly [number, number]> = [];
  const steam2: Array<readonly [number, number]> = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    steam1.push([700 + 16 * Math.sin(t * 4.5), 462 - 85 * t]);
    steam2.push([748 + 14 * Math.sin(t * 4.5 + 1.2), 462 - 75 * t]);
  }
  polyline(steam1, 9, STEAM, 0.75);
  polyline(steam2, 9, STEAM, 0.7);
}

// ---------------------------------------------------------------- vignette
function vignette(): void {
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x - 512, y - 512) / 724;
      const t = Math.min(1, Math.max(0, (d - 0.55) / 0.45));
      const a = 0.1 * t * t;
      if (a > 0) px(x, y, [107, 66, 38], a);
    }
  }
}

// ---------------------------------------------------------------- PNG encode
const CRC_TABLE: Uint32Array = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcData = new Uint8Array(4 + data.length);
  crcData.set(out.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc32(crcData));
  return out;
}

function encodePNG(): Buffer {
  // Raw scanlines: filter byte 0 + RGB per pixel.
  const raw = new Uint8Array(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0;
    for (let x = 0; x < W; x++) {
      const si = (y * W + x) * 4;
      const di = y * (1 + W * 3) + 1 + x * 3;
      raw[di] = buf[si];
      raw[di + 1] = buf[si + 1];
      raw[di + 2] = buf[si + 2];
    }
  }
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, W);
  iv.setUint32(4, H);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = deflateSync(raw, { level: 9 });
  const iend = chunk("IEND", new Uint8Array(0));
  return Buffer.concat([
    Buffer.from(sig),
    chunk("IHDR", ihdr),
    chunk("IDAT", new Uint8Array(idat)),
    iend,
  ]);
}

// ---------------------------------------------------------------- main
background();
decorBehind();
drawRobot();
vignette();

mkdirSync("/output", { recursive: true });
writeFileSync("/output/entry.png", encodePNG());
