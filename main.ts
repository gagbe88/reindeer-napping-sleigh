import { mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';

// Draws one 1024 by 1024 wordless picture: a reindeer asleep on the job in the snow,
// harness half on, while the loaded sleigh waits. Standard library only.

const W = 1024;
const H = 1024;
const SS = 2;
const RW = W * SS;
const RH = H * SS;

type C = [number, number, number];
type P = [number, number];

const buf = new Float32Array(RW * RH * 3);

const OUT: C = [38, 24, 30];
const SNOW: C = [246, 249, 255];
const SNOW_SHADE: C = [196, 211, 238];

function mix(a: C, b: C, t: number): C {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

function mul(c: C, f: number): C {
  return [c[0] * f, c[1] * f, c[2] * f];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(0x5e1f2026);

function blend(x: number, y: number, c: C, a: number): void {
  if (a <= 0 || x < 0 || y < 0 || x >= RW || y >= RH) return;
  const i = (y * RW + x) * 3;
  const ia = a > 1 ? 1 : a;
  buf[i] += (c[0] - buf[i]) * ia;
  buf[i + 1] += (c[1] - buf[i + 1]) * ia;
  buf[i + 2] += (c[2] - buf[i + 2]) * ia;
}

type ShapeOpt = {
  alpha?: number;
  ang?: number;
  shade?: C;
  cut?: number;
  light?: C;
  lightY?: number;
  outline?: number;
  oc?: C;
};

function tone(base: C, o: ShapeOpt, px: number, py: number, cy: number, ry: number): C {
  let c = base;
  if (o.light && py < cy - ry * (o.lightY ?? 0.32)) c = mix(c, o.light, 0.4);
  if (o.shade && py > cy + ry * (o.cut ?? 0.18)) c = o.shade;
  return c;
}

function ellipse(cx: number, cy: number, rx: number, ry: number, base: C, o: ShapeOpt = {}): void {
  const ow = o.outline ?? 0;
  if (ow > 0) ellipseRaw(cx, cy, rx + ow, ry + ow, o.oc ?? OUT, 1, o.ang ?? 0, null, cx, cy, ry);
  ellipseRaw(cx, cy, rx, ry, base, o.alpha ?? 1, o.ang ?? 0, o, cx, cy, ry);
}

function ellipseRaw(
  cx: number, cy: number, rx: number, ry: number,
  base: C, alpha: number, ang: number, o: ShapeOpt | null,
  shadeCy: number, shadeRy: number,
): void {
  const ca = Math.cos(-ang);
  const sa = Math.sin(-ang);
  const ex = Math.sqrt(rx * rx * ca * ca + ry * ry * sa * sa) + 1;
  const ey = Math.sqrt(rx * rx * sa * sa + ry * ry * ca * ca) + 1;
  const x0 = Math.max(0, Math.floor((cx - ex) * SS));
  const x1 = Math.min(RW - 1, Math.ceil((cx + ex) * SS));
  const y0 = Math.max(0, Math.floor((cy - ey) * SS));
  const y1 = Math.min(RH - 1, Math.ceil((cy + ey) * SS));
  const irx = 1 / (rx * rx);
  const iry = 1 / (ry * ry);
  for (let py = y0; py <= y1; py++) {
    const wy = (py + 0.5) / SS;
    for (let px = x0; px <= x1; px++) {
      const wx = (px + 0.5) / SS;
      const dx = wx - cx;
      const dy = wy - cy;
      const lx = dx * ca - dy * sa;
      const ly = dx * sa + dy * ca;
      if (lx * lx * irx + ly * ly * iry <= 1) {
        const c = o ? tone(base, o, wx, wy, shadeCy, shadeRy) : base;
        blend(px, py, c, alpha);
      }
    }
  }
}

function poly(pts: P[], base: C, o: ShapeOpt = {}): void {
  const ow = o.outline ?? 0;
  if (ow > 0) {
    const oc = o.oc ?? OUT;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      line(a[0], a[1], b[0], b[1], ow * 2, oc, 1);
    }
    for (const p of pts) dot(p[0], p[1], ow, oc, 1);
  }
  polyRaw(pts, base, o.alpha ?? 1, o);
}

function polyRaw(pts: P[], base: C, alpha: number, o: ShapeOpt | null): void {
  let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
  for (const p of pts) {
    if (p[0] < minX) minX = p[0];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  const cy = (minY + maxY) / 2;
  const ry = Math.max(1, (maxY - minY) / 2);
  const x0 = Math.max(0, Math.floor(minX * SS));
  const x1 = Math.min(RW - 1, Math.ceil(maxX * SS));
  const y0 = Math.max(0, Math.floor(minY * SS));
  const y1 = Math.min(RH - 1, Math.ceil(maxY * SS));
  for (let py = y0; py <= y1; py++) {
    const wy = (py + 0.5) / SS;
    for (let px = x0; px <= x1; px++) {
      const wx = (px + 0.5) / SS;
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const xi = pts[i][0], yi = pts[i][1];
        const xj = pts[j][0], yj = pts[j][1];
        if ((yi > wy) !== (yj > wy) && wx < ((xj - xi) * (wy - yi)) / (yj - yi) + xi) inside = !inside;
      }
      if (inside) {
        const c = o ? tone(base, o, wx, wy, cy, ry) : base;
        blend(px, py, c, alpha);
      }
    }
  }
}

function dot(cx: number, cy: number, r: number, c: C, a = 1): void {
  ellipse(cx, cy, r, r, c, { alpha: a });
}

function line(x1: number, y1: number, x2: number, y2: number, w: number, c: C, a = 1): void {
  const hw = w / 2;
  const minX = Math.max(0, Math.floor((Math.min(x1, x2) - hw) * SS));
  const maxX = Math.min(RW - 1, Math.ceil((Math.max(x1, x2) + hw) * SS));
  const minY = Math.max(0, Math.floor((Math.min(y1, y2) - hw) * SS));
  const maxY = Math.min(RH - 1, Math.ceil((Math.max(y1, y2) + hw) * SS));
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy || 1;
  for (let py = minY; py <= maxY; py++) {
    const wy = (py + 0.5) / SS;
    for (let px = minX; px <= maxX; px++) {
      const wx = (px + 0.5) / SS;
      let t = ((wx - x1) * dx + (wy - y1) * dy) / len2;
      if (t < 0) t = 0;
      if (t > 1) t = 1;
      const qx = x1 + dx * t - wx;
      const qy = y1 + dy * t - wy;
      if (qx * qx + qy * qy <= hw * hw) blend(px, py, c, a);
    }
  }
}

function bone(x1: number, y1: number, x2: number, y2: number, w: number, c: C): void {
  line(x1, y1, x2, y2, w + 12, OUT, 1);
  line(x1, y1, x2, y2, w, c, 1);
}

function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, w: number, c: C, a = 1): void {
  const steps = Math.max(8, Math.ceil((Math.abs(a1 - a0) * Math.max(rx, ry)) / 4));
  let px = cx + Math.cos(a0) * rx;
  let py = cy + Math.sin(a0) * ry;
  for (let i = 1; i <= steps; i++) {
    const t = a0 + ((a1 - a0) * i) / steps;
    const nx = cx + Math.cos(t) * rx;
    const ny = cy + Math.sin(t) * ry;
    line(px, py, nx, ny, w, c, a);
    px = nx;
    py = ny;
  }
}

function roundRect(x: number, y: number, w: number, h: number, r: number, base: C, o: ShapeOpt = {}): void {
  const ow = o.outline ?? 0;
  if (ow > 0) roundRectRaw(x - ow, y - ow, w + ow * 2, h + ow * 2, r + ow, o.oc ?? OUT, 1, null);
  roundRectRaw(x, y, w, h, r, base, o.alpha ?? 1, o);
}

function roundRectRaw(x: number, y: number, w: number, h: number, r: number, base: C, alpha: number, o: ShapeOpt | null): void {
  const rr = Math.min(r, w / 2, h / 2);
  const pts: P[] = [];
  const corners: [number, number, number][] = [
    [x + w - rr, y + rr, -Math.PI / 2],
    [x + w - rr, y + h - rr, 0],
    [x + rr, y + h - rr, Math.PI / 2],
    [x + rr, y + rr, Math.PI],
  ];
  for (const [ccx, ccy, a0] of corners) {
    for (let i = 0; i <= 8; i++) {
      const a = a0 + (i / 8) * (Math.PI / 2);
      pts.push([ccx + Math.cos(a) * rr, ccy + Math.sin(a) * rr]);
    }
  }
  polyRaw(pts, base, alpha, o);
}

function glow(cx: number, cy: number, r: number, c: C, strength: number): void {
  const x0 = Math.max(0, Math.floor((cx - r) * SS));
  const x1 = Math.min(RW - 1, Math.ceil((cx + r) * SS));
  const y0 = Math.max(0, Math.floor((cy - r) * SS));
  const y1 = Math.min(RH - 1, Math.ceil((cy + r) * SS));
  for (let py = y0; py <= y1; py++) {
    const wy = (py + 0.5) / SS;
    for (let px = x0; px <= x1; px++) {
      const wx = (px + 0.5) / SS;
      const d = Math.hypot(wx - cx, wy - cy) / r;
      if (d < 1) blend(px, py, c, strength * (1 - d) * (1 - d));
    }
  }
}

function rotPts(pts: P[], cx: number, cy: number, ang: number): P[] {
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  return pts.map((p) => [cx + (p[0] - cx) * ca - (p[1] - cy) * sa, cy + (p[0] - cx) * sa + (p[1] - cy) * ca] as P);
}

// ---------- scene ----------

function sky(): void {
  for (let y = 0; y < RH; y++) {
    const t = y / (H * 0.78);
    let c = mix([10, 19, 52], [61, 37, 82], Math.min(1, t));
    if (t > 0.62) c = mix(c, [112, 62, 76], (t - 0.62) / 0.38 * 0.55);
    const row = y * RW * 3;
    for (let x = 0; x < RW; x++) {
      buf[row + x * 3] = c[0];
      buf[row + x * 3 + 1] = c[1];
      buf[row + x * 3 + 2] = c[2];
    }
  }
  for (let i = 0; i < 110; i++) {
    const x = rand() * W;
    const y = rand() * 560;
    const r = 0.7 + rand() * 1.9;
    const a = 0.25 + rand() * 0.55;
    dot(x, y, r, [255, 244, 214], a);
  }
}

function moon(): void {
  glow(214, 156, 200, [255, 226, 160], 0.16);
  ellipse(214, 156, 106, 106, [255, 244, 205]);
  ellipse(182, 124, 54, 38, [255, 253, 238], { alpha: 0.4 });
  const craters: [number, number, number][] = [
    [172, 122, 18], [248, 110, 11], [252, 186, 21], [186, 194, 12], [208, 152, 8], [280, 150, 9],
  ];
  for (const [x, y, r] of craters) dot(x, y, r, [241, 222, 166], 0.55);
}

function ground(): void {
  for (let y = 686; y < H; y++) {
    const t = Math.min(1, (y - 686) / 300);
    const c = mix([205, 219, 244], [250, 252, 255], t);
    for (let x = 0; x < W; x++) {
      const i = (y * SS * RW + x * SS) * 3;
      for (let dy = 0; dy < SS; dy++) {
        for (let dx = 0; dx < SS; dx++) {
          const j = i + dy * RW * 3 + dx * 3;
          buf[j] = c[0];
          buf[j + 1] = c[1];
          buf[j + 2] = c[2];
        }
      }
    }
  }
  ellipse(380, 704, 520, 62, [232, 240, 255], { alpha: 0.9 });
  ellipse(850, 716, 380, 52, [228, 237, 253], { alpha: 0.85 });
  ellipse(512, 960, 720, 210, [250, 252, 255], { alpha: 0.95 });
  ellipse(150, 850, 260, 60, [222, 232, 250], { alpha: 0.75 });
  ellipse(850, 890, 300, 54, [220, 231, 250], { alpha: 0.7 });
}

function pine(x: number, base: number, h: number, w: number, dark: C, mid: C): void {
  poly([[x, base - 26], [x - 14, base], [x + 14, base]], [58, 42, 40], {});
  for (let i = 0; i < 3; i++) {
    const top = base - h + (i * h) / 3.4;
    const half = (w / 2) * (0.48 + i * 0.26);
    const bot = top + h / 2.1;
    const col = i === 0 ? mid : dark;
    poly([[x, top], [x - half, bot], [x + half, bot]], col, { outline: 5 });
    poly([[x, top], [x - half * 0.72, top + (bot - top) * 0.55], [x + half * 0.72, top + (bot - top) * 0.55]], SNOW, { alpha: 0.86 });
  }
}

function trees(): void {
  pine(78, 742, 350, 160, [20, 62, 64], [27, 84, 78]);
  pine(190, 730, 285, 128, [16, 52, 58], [23, 74, 72]);
  pine(930, 748, 320, 150, [17, 55, 60], [24, 78, 74]);
  pine(1002, 720, 250, 118, [14, 47, 55], [21, 69, 68]);
}

function giftSack(cx: number, cy: number, w: number, h: number, base: C, tie: C): void {
  ellipse(cx, cy + h * 0.18, w * 0.5, h * 0.5, base, {
    outline: 8, shade: mul(base, 0.78), light: mix(base, [255, 255, 255], 0.35), cut: 0.05,
  });
  poly([
    [cx - w * 0.18, cy - h * 0.16], [cx - w * 0.25, cy - h * 0.5],
    [cx + w * 0.25, cy - h * 0.5], [cx + w * 0.18, cy - h * 0.16],
  ], base, { outline: 8, shade: mul(base, 0.86), cut: 0.2 });
  line(cx - w * 0.27, cy - h * 0.5, cx + w * 0.27, cy - h * 0.5, 11, tie, 1);
  ellipse(cx - w * 0.12, cy - h * 0.55, 14, 9, tie, { ang: -0.4, outline: 4 });
  ellipse(cx + w * 0.12, cy - h * 0.55, 14, 9, tie, { ang: 0.4, outline: 4 });
  dot(cx, cy - h * 0.52, 8, mix(tie, [255, 255, 255], 0.25), 1);
  arc(cx - w * 0.12, cy + h * 0.1, w * 0.24, h * 0.2, -0.6, 0.7, 3, mul(base, 0.7), 0.7);
}

function sleigh(): void {
  const cx = 830;
  const cy = 596;
  const ang = -0.10;
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  const T = (p: P): P => [cx + p[0] * ca - p[1] * sa, cy + p[0] * sa + p[1] * ca];

  // long runner, front curl at the left, sunk at the right
  const runner: P[] = [
    T([-214, 106]), T([-232, 78]), T([-226, 48]), T([-208, 34]), T([-188, 48]),
    T([-198, 62]), T([-206, 82]), T([-190, 104]),
  ];
  for (let i = 0; i < runner.length - 1; i++) {
    line(runner[i][0], runner[i][1], runner[i + 1][0], runner[i + 1][1], 22, OUT, 1);
  }
  for (let i = 0; i < runner.length - 1; i++) {
    line(runner[i][0], runner[i][1], runner[i + 1][0], runner[i + 1][1], 11, [246, 190, 70], 1);
  }
  line(T([-168, 106])[0], T([-168, 106])[1], T([186, 106])[0], T([186, 106])[1], 24, OUT, 1);
  line(T([-168, 106])[0], T([-168, 106])[1], T([186, 106])[0], T([186, 106])[1], 12, [246, 190, 70], 1);
  const curl: P[] = [T([186, 106]), T([204, 88]), T([210, 62]), T([200, 42]), T([184, 48]), T([192, 64]), T([194, 88])];
  for (let i = 0; i < curl.length - 1; i++) line(curl[i][0], curl[i][1], curl[i + 1][0], curl[i + 1][1], 22, OUT, 1);
  for (let i = 0; i < curl.length - 1; i++) line(curl[i][0], curl[i][1], curl[i + 1][0], curl[i + 1][1], 11, [246, 190, 70], 1);

  // struts
  for (const sx of [-120, -10, 110]) {
    line(T([sx, 52])[0], T([sx, 52])[1], T([sx, 108])[0], T([sx, 108])[1], 14, OUT, 1);
    line(T([sx, 52])[0], T([sx, 52])[1], T([sx, 108])[0], T([sx, 108])[1], 6, [246, 190, 70], 1);
  }

  // back rest, drawn behind the body
  const back: P[] = [T([62, -96]), T([126, -214]), T([198, -192]), T([154, -54]), T([112, -40])];
  poly(back, [172, 30, 44], { outline: 10, shade: [134, 20, 32], cut: 0.25, light: [238, 92, 74], lightY: 0.4 });
  line(T([112, -74])[0], T([112, -74])[1], T([184, -178])[0], T([184, -178])[1], 7, [250, 205, 112], 1);

  // sleigh body, side view
  const body: P[] = [
    T([-196, -22]), T([-164, -84]), T([-74, -118]), T([54, -122]), T([150, -96]),
    T([186, -46]), T([176, 10]), T([128, 52]), T([18, 66]), T([-112, 58]), T([-180, 26]),
  ];
  poly(body, [212, 48, 52], {
    outline: 10, shade: [156, 24, 38], cut: 0.16,
    light: [242, 104, 82], lightY: 0.22,
  });
  // gold trim and panel line
  const trim: P[] = [T([-178, 22]), T([-112, 54]), T([18, 62]), T([128, 48]), T([174, 6])];
  for (let i = 0; i < trim.length - 1; i++) line(trim[i][0], trim[i][1], trim[i + 1][0], trim[i + 1][1], 8, [247, 193, 78], 1);
  line(T([-150, -70])[0], T([-150, -70])[1], T([150, -78])[0], T([150, -78])[1], 5, [246, 178, 76], 0.85);

  // seat cushion and snowy rim
  const seat: P[] = [T([-128, -66]), T([36, -78]), T([40, -36]), T([-124, -26])];
  poly(seat, [104, 34, 62], { outline: 7, shade: [72, 24, 46], cut: 0.1 });
  const rim: P[] = [T([-176, -84]), T([-72, -118]), T([56, -122]), T([152, -96]), T([158, -86]), T([52, -110]), T([-70, -106]), T([-170, -74])];
  poly(rim, SNOW, { alpha: 0.95 });

  // gift sacks piled on the sleigh
  giftSack(736, 448, 164, 178, [58, 128, 96], [250, 196, 92]);
  giftSack(866, 454, 150, 166, [206, 62, 64], [248, 202, 104]);
  giftSack(800, 374, 126, 132, [242, 182, 62], [198, 60, 60]);
  // a small parcel
  roundRect(930, 500, 74, 64, 9, [228, 86, 78], { outline: 8, shade: [178, 48, 52], cut: 0.2 });
  line(967, 500, 967, 564, 11, [250, 208, 112], 1);
  line(930, 532, 1004, 532, 11, [250, 208, 112], 1);

  // lantern hanging from the back of the sleigh
  line(934, 520, 944, 300, 12, OUT, 1);
  line(934, 520, 944, 300, 6, [96, 62, 46], 1);
  line(944, 300, 968, 322, 9, OUT, 1);
  line(968, 322, 968, 336, 7, [80, 56, 48], 1);
  const lx = 968;
  const ly = 386;
  arc(lx, ly - 50, 20, 16, Math.PI * 1.05, Math.PI * 1.95, 6, [88, 60, 46], 1);
  roundRect(lx - 30, ly - 34, 60, 76, 9, [255, 190, 82], { outline: 8 });
  roundRect(lx - 20, ly - 24, 40, 56, 6, [255, 236, 158], { alpha: 0.95 });
  line(lx, ly - 24, lx, ly + 32, 4, [255, 252, 228], 0.8);
  roundRect(lx - 34, ly - 40, 68, 14, 5, [210, 130, 54], { outline: 6 });
  roundRect(lx - 34, ly + 36, 68, 14, 5, [210, 130, 54], { outline: 6 });
}

function harnessBell(cx: number, cy: number, r: number, tilt: number): void {
  ellipse(cx, cy, r, r * 0.96, [250, 194, 74], {
    ang: tilt, outline: 6, shade: [206, 132, 40], cut: 0.05, light: [255, 235, 166], lightY: 0.3,
  });
  line(cx - Math.sin(tilt) * r * 0.7, cy - Math.cos(tilt) * r * 0.7,
    cx + Math.sin(tilt) * r * 0.55, cy + Math.cos(tilt) * r * 0.55, 5, [118, 70, 34], 1);
  dot(cx + Math.cos(tilt) * r * 0.35, cy + Math.sin(tilt) * r * 0.35, r * 0.17, [126, 78, 38], 1);
}

function reindeer(): void {
  const FUR: C = [201, 138, 75];
  const FUR_D: C = [163, 100, 47];
  const FUR_L: C = [232, 184, 120];
  const CREAM: C = [242, 211, 165];
  const PINK: C = [232, 118, 140];

  // body shadow and deep snow bed
  ellipse(520, 920, 350, 72, SNOW_SHADE, { alpha: 0.7 });

  // tail
  ellipse(804, 742, 40, 52, FUR, { ang: 0.5, outline: 9, shade: FUR_D, cut: 0.1, light: FUR_L });
  ellipse(824, 772, 24, 27, CREAM, { ang: 0.5, outline: 7 });

  // hind leg
  line(736, 840, 858, 912, 72, OUT, 1);
  line(736, 840, 858, 912, 56, FUR, 1);
  ellipse(864, 920, 40, 29, [62, 42, 40], { ang: 0.4, outline: 8 });
  ellipse(872, 914, 19, 8, [94, 68, 60], { alpha: 0.7 });

  // main body
  ellipse(510, 726, 306, 196, FUR, {
    ang: -0.06, outline: 11, shade: FUR_D, cut: 0.14, light: FUR_L, lightY: 0.3,
  });
  // haunch and shoulder masses
  ellipse(690, 742, 158, 160, FUR, { ang: -0.05, outline: 10, shade: FUR_D, cut: 0.2, light: FUR_L });
  ellipse(370, 720, 145, 165, FUR, { ang: -0.15, outline: 10, shade: FUR_D, cut: 0.2, light: FUR_L });

  // pale belly and chest
  ellipse(515, 806, 232, 84, CREAM, { ang: -0.06, alpha: 0.95 });
  ellipse(392, 750, 90, 104, CREAM, { ang: -0.2, alpha: 0.8 });

  // front legs sprawled toward the viewer
  line(398, 836, 268, 952, 64, OUT, 1);
  line(398, 836, 268, 952, 48, FUR, 1);
  ellipse(256, 960, 44, 29, [62, 42, 40], { ang: -0.5, outline: 8 });
  line(462, 868, 386, 966, 58, OUT, 1);
  line(462, 868, 386, 966, 42, FUR, 1);
  ellipse(378, 974, 40, 25, [62, 42, 40], { ang: -0.35, outline: 8 });

  // ears, flopped and relaxed
  ellipse(368, 520, 74, 35, FUR, { ang: 0.42, outline: 10, shade: FUR_D, cut: 0.1 });
  ellipse(370, 522, 45, 19, [226, 160, 126], { ang: 0.42 });
  ellipse(176, 518, 66, 33, FUR, { ang: -0.5, outline: 10, shade: FUR_D, cut: 0.1 });
  ellipse(176, 520, 39, 17, [226, 160, 126], { ang: -0.5 });

  // antlers
  const ANT: C = [235, 207, 164];
  bone(240, 512, 202, 398, 22, ANT);
  bone(202, 398, 148, 338, 17, ANT);
  bone(210, 436, 270, 392, 15, ANT);
  bone(202, 398, 202, 310, 14, ANT);
  bone(330, 502, 356, 384, 22, ANT);
  bone(356, 384, 414, 326, 16, ANT);
  bone(348, 420, 290, 372, 14, ANT);
  bone(356, 384, 362, 302, 13, ANT);

  // neck joining head to body
  ellipse(328, 666, 145, 162, FUR, {
    ang: -0.25, outline: 10, shade: FUR_D, cut: 0.18, light: FUR_L,
  });

  // head
  ellipse(272, 622, 146, 126, FUR, {
    ang: -0.16, outline: 11, shade: FUR_D, cut: 0.16, light: FUR_L, lightY: 0.28,
  });
  // muzzle
  ellipse(146, 694, 102, 78, [216, 162, 104], { ang: -0.18, outline: 9, shade: [188, 130, 78], cut: 0.12 });

  // closed crescent eyes, set in soft lids
  ellipse(212, 610, 41, 27, mix(FUR, FUR_D, 0.45), { alpha: 0.55 });
  ellipse(308, 596, 38, 25, mix(FUR, FUR_D, 0.45), { alpha: 0.55 });
  arc(212, 610, 34, 18, 0.18, Math.PI - 0.18, 10, OUT, 1);
  arc(308, 596, 31, 16, 0.2, Math.PI - 0.2, 10, OUT, 1);
  line(180, 606, 168, 598, 4, OUT, 1);
  line(182, 618, 170, 616, 4, OUT, 1);
  line(338, 592, 350, 584, 4, OUT, 1);
  line(337, 603, 349, 601, 4, OUT, 1);
  arc(212, 596, 30, 15, Math.PI + 0.5, Math.PI * 2 - 0.5, 5, FUR_D, 0.9);
  arc(308, 582, 27, 14, Math.PI + 0.5, Math.PI * 2 - 0.5, 5, FUR_D, 0.9);
  // relaxed brows
  arc(214, 568, 32, 14, Math.PI + 0.6, Math.PI * 2 - 0.6, 6, FUR_D, 0.9);
  arc(308, 554, 30, 13, Math.PI + 0.6, Math.PI * 2 - 0.6, 6, FUR_D, 0.9);

  // big nose
  ellipse(82, 680, 40, 32, [56, 36, 40], { ang: -0.18, outline: 7 });
  ellipse(68, 668, 12, 8, [120, 92, 92], { ang: -0.18, alpha: 0.75 });
  // nostril and snot bubble
  dot(70, 700, 5, [30, 20, 24], 0.9);
  const bx = 58;
  const by = 632;
  ellipse(bx, by, 28, 25, [186, 228, 244], { alpha: 0.82 });
  ellipse(bx, by, 28, 25, [186, 228, 244], { alpha: 0, outline: 4, oc: [124, 184, 210] });
  ellipse(bx - 8, by - 8, 8, 6, [255, 255, 255], { alpha: 0.9 });
  ellipse(bx + 19, by + 8, 8, 7, [186, 228, 244], { alpha: 0.8 });

  // mouth, tongue and drool
  arc(134, 728, 40, 20, 0.15, Math.PI - 0.15, 6, [92, 52, 42], 1);
  ellipse(144, 762, 30, 46, PINK, { ang: 0.25, outline: 6, shade: [206, 88, 114], cut: 0.05 });
  line(142, 738, 148, 792, 4, [196, 78, 106], 0.85);
  // drool
  ellipse(112, 754, 11, 20, [196, 232, 244], { alpha: 0.85 });
  line(112, 764, 110, 816, 9, [196, 232, 244], 0.8);
  ellipse(110, 824, 12, 14, [196, 232, 244], { alpha: 0.85 });
  ellipse(108, 819, 4, 5, [255, 255, 255], { alpha: 0.9 });

  // harness: noseband, brow band, collar, girth
  const RED: C = [180, 40, 48];
  const RED_D: C = [136, 24, 38];
  const GOLD: C = [246, 192, 76];
  line(78, 642, 208, 662, 16, OUT, 1);
  line(78, 642, 208, 662, 9, RED, 1);
  dot(112, 648, 7, GOLD, 1);
  dot(170, 657, 7, GOLD, 1);
  line(184, 528, 332, 546, 20, OUT, 1);
  line(184, 528, 332, 546, 11, RED, 1);
  ellipse(256, 537, 14, 13, GOLD, { outline: 4 });
  // collar
  arc(330, 690, 120, 135, -2.1, 1.0, 28, OUT, 1);
  arc(330, 690, 120, 135, -2.1, 1.0, 16, RED, 1);
  // girth strap across the body
  line(600, 566, 630, 890, 32, OUT, 1);
  line(600, 566, 630, 890, 20, RED, 1);
  roundRect(600, 708, 42, 50, 8, GOLD, { outline: 6 });
  roundRect(609, 719, 23, 27, 5, [255, 226, 148], { alpha: 0.9 });
  // shoulder strap
  line(438, 578, 510, 905, 22, OUT, 1);
  line(438, 578, 510, 905, 12, RED_D, 1);

  // dangling strap with two bells askew
  line(625, 756, 562, 858, 13, OUT, 1);
  line(625, 756, 562, 858, 7, RED, 1);
  line(562, 858, 526, 908, 11, OUT, 1);
  line(562, 858, 526, 908, 5, RED, 1);
  harnessBell(544, 890, 32, -0.5);
  harnessBell(592, 944, 25, 0.35);
}

function carrot(): void {
  ellipse(96, 872, 66, 16, [206, 219, 242], { alpha: 0.8 });
  const pts: P[] = [[20, 842], [144, 812], [156, 846]];
  poly(pts, [240, 128, 44], { outline: 7, shade: [204, 92, 32], cut: 0.08, light: [255, 176, 88] });
  line(58, 836, 96, 828, 4, [204, 92, 32], 0.7);
  line(74, 856, 112, 848, 4, [204, 92, 32], 0.7);
  for (const [x2, y2] of [[132, 780], [152, 774], [170, 784]] as P[]) {
    line(142, 812, x2, y2, 10, OUT, 1);
    line(142, 812, x2, y2, 5, [76, 148, 76], 1);
  }
  ellipse(38, 836, 16, 5, SNOW, { alpha: 0.9 });
}

function snowfall(): void {
  for (let i = 0; i < 150; i++) {
    const x = rand() * W;
    const y = rand() * H;
    const r = 1.6 + rand() * 5.4;
    const a = 0.35 + rand() * 0.6;
    ellipse(x, y, r, r, [255, 255, 255], { alpha: a });
  }
  for (let i = 0; i < 12; i++) {
    const x = rand() * W;
    const y = rand() * 700;
    const r = 8 + rand() * 7;
    glow(x, y, r * 2.1, [255, 255, 255], 0.12);
    ellipse(x, y, r, r, [255, 255, 255], { alpha: 0.85 });
  }
}

function render(): void {
  sky();
  moon();
  ground();
  trees();
  sleigh();
  reindeer();
  carrot();
  glow(968, 420, 260, [255, 176, 96], 0.13);
  glow(968, 420, 150, [255, 214, 140], 0.15);
  glow(930, 740, 220, [255, 196, 130], 0.08);
  snowfall();
  // foreground snow drift over the sunk runner and hooves
  ellipse(972, 706, 58, 26, SNOW, { alpha: 0.96 });
  ellipse(392, 1012, 230, 46, SNOW, { alpha: 0.9 });
}

// ---------- PNG ----------

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

function crc32(b: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function downsample(): Uint8Array {
  const out = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 3;
      let r = 0, g = 0, b = 0;
      for (let dy = 0; dy < SS; dy++) {
        const row = ((y * SS + dy) * RW + x * SS) * 3;
        for (let dx = 0; dx < SS; dx++) {
          const i = row + dx * 3;
          r += buf[i];
          g += buf[i + 1];
          b += buf[i + 2];
        }
      }
      const n = SS * SS;
      out[o] = Math.max(0, Math.min(255, Math.round(r / n)));
      out[o + 1] = Math.max(0, Math.min(255, Math.round(g / n)));
      out[o + 2] = Math.max(0, Math.min(255, Math.round(b / n)));
    }
  }
  return out;
}

function encodePng(rgb: Uint8Array): Buffer {
  const stride = W * 3;
  const raw = Buffer.alloc(H * (stride + 1));
  const prev = new Uint8Array(stride);
  const cand: Uint8Array[] = [new Uint8Array(stride), new Uint8Array(stride), new Uint8Array(stride)];
  for (let y = 0; y < H; y++) {
    const row = rgb.subarray(y * stride, (y + 1) * stride);
    for (let i = 0; i < stride; i++) {
      const a = i >= 3 ? row[i - 3] : 0;
      const b = prev[i];
      cand[0][i] = row[i];
      cand[1][i] = (row[i] - a) & 0xff;
      cand[2][i] = (row[i] - b) & 0xff;
    }
    let best = 0;
    let bestScore = Infinity;
    for (let f = 0; f < 3; f++) {
      let score = 0;
      const c = cand[f];
      for (let i = 0; i < stride; i++) {
        const v = c[i] < 128 ? c[i] : 256 - c[i];
        score += v;
      }
      if (score < bestScore) {
        bestScore = score;
        best = f;
      }
    }
    const off = y * (stride + 1);
    raw[off] = best;
    raw.set(cand[best], off + 1);
    prev.set(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

render();
const png = encodePng(downsample());
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, 'entry.png');
writeFileSync(outFile, png, { mode: 0o644 });
chmodSync(outFile, 0o644);
console.log(`wrote ${outFile} (${W}x${H}, ${png.length} bytes)`);
