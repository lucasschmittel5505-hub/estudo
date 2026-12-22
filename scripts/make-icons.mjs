/**
 * Desenhos da identidade, sem dependências:
 *   node scripts/make-icons.mjs           ícones PNG do app (public/icons)
 *   node scripts/make-icons.mjs --faixa   também refaz a faixa de salgueiro (src/ui/willow.svg)
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

// ---------------------------------------------------------------- Folha de salgueiro

const TAU = Math.PI * 2;

/**
 * Folha estreita, levemente curva, cortada ao meio pela nervura (como na xilogravura).
 * Devolve as duas metades como polígonos. (x, y) é o pé da folha; `a` é a direção.
 */
function leaf({ x, y, a, len, w, bend = 0.12, gap = 0.9 }, steps = 9) {
  const at = (t, off) => {
    const curve = bend * len * Math.sin(t * Math.PI * 0.9);
    const u = t * len;
    const v = curve + off;
    return [x + u * Math.cos(a) - v * Math.sin(a), y + u * Math.sin(a) + v * Math.cos(a)];
  };
  // Mais larga perto do pé, ponta comprida.
  const half = (t) => (w / 2) * Math.sin(Math.PI * Math.pow(t, 0.72)) ** 0.9;
  const vein = (t) => (gap / 2) * (1 - t) ** 0.6;
  const halves = [1, -1].map((side) => {
    const pts = [];
    for (let i = 0; i <= steps; i++) pts.push(at(i / steps, side * Math.max(half(i / steps), 0)));
    for (let i = steps - 1; i > 0; i--) {
      const t = i / steps;
      if (half(t) > vein(t)) pts.push(at(t, side * vein(t)));
    }
    return pts;
  });
  return halves;
}

/** Contorno grosso de uma linha: polígono para o ramo. */
function ribbon(points, width) {
  const l = [];
  const r = [];
  points.forEach(([x, y], i) => {
    const [ax, ay] = points[Math.max(0, i - 1)];
    const [bx, by] = points[Math.min(points.length - 1, i + 1)];
    const d = Math.hypot(bx - ax, by - ay) || 1;
    const w = typeof width === 'function' ? width(i / (points.length - 1)) : width;
    l.push([x - ((by - ay) / d) * (w / 2), y + ((bx - ax) / d) * (w / 2)]);
    r.push([x + ((by - ay) / d) * (w / 2), y - ((bx - ax) / d) * (w / 2)]);
  });
  return [...l, ...r.reverse()];
}

// ---------------------------------------------------------------- Faixa repetível

const W = 120;
const H = 400;

function willow() {
  const wave = (y) => W / 2 + 30 * Math.sin((TAU * y) / H);
  const slope = (y) => ((30 * TAU) / H) * Math.cos((TAU * y) / H);
  const stem = [];
  for (let y = 0; y <= H; y += 5) stem.push([wave(y), y]);

  const shapes = [ribbon([[wave(-5), -5], ...stem, [wave(H + 5), H + 5]], 2.6)];
  // Em cada curva sai um raminho que enche o vão do outro lado.
  const twig = (y0, dir) => {
    const x0 = wave(y0);
    const [cx, cy, ex, ey] = [x0 - dir * 34, y0 + 34, x0 - dir * 42, y0 + 122];
    return Array.from({ length: 21 }, (_, i) => {
      const t = i / 20;
      return [(1 - t) ** 2 * x0 + 2 * t * (1 - t) * cx + t * t * ex, (1 - t) ** 2 * y0 + 2 * t * (1 - t) * cy + t * t * ey];
    });
  };
  const twigs = [twig(42, 1), twig(42 + H / 2, -1)];
  for (const t of twigs) shapes.push(ribbon(t, (k) => 2 - 1.2 * k));

  // Pontos já ocupados, para as folhas nunca se tocarem (perto do pé, a folha encosta no próprio ramo).
  const taken = [...stem, ...twigs.flat()].map(([x, y]) => ({ x, y, r: 1.6, stem: true }));
  const free = ([x, y, t], room) =>
    x > room + 1 &&
    x < W - room - 1 &&
    taken.every((p) => {
      if (p.stem && t < 0.42) return true;
      const dy = Math.abs((((y - p.y + H / 2) % H) + H) % H - H / 2);
      return Math.hypot(x - p.x, dy) > p.r + room;
    });
  const spine = (l, from = 0.2) => {
    const pts = [];
    for (let t = from; t <= 1.001; t += 0.08) {
      const v = l.bend * l.len * Math.sin(t * Math.PI * 0.9);
      pts.push([l.x + t * l.len * Math.cos(l.a) - v * Math.sin(l.a), l.y + t * l.len * Math.sin(l.a) + v * Math.cos(l.a), t]);
    }
    return pts;
  };
  const place = (l, room) => {
    const pts = spine(l);
    const r = (t) => (l.w / 2) * Math.sin(Math.PI * Math.pow(Math.min(t, 1), 0.72));
    if (!pts.every((p) => free(p, r(p[2]) + room))) return false;
    for (const [x, y, t] of spine(l, 0.12)) taken.push({ x, y, r: Math.max(0.6, r(t)) });
    for (const dy of [-H, 0, H]) {
      const ys = pts.map((p) => p[1] + dy);
      if (Math.max(...ys) > -8 && Math.min(...ys) < H + 8) shapes.push(...leaf({ ...l, y: l.y + dy }));
    }
    return true;
  };

  // As folhas caem do ramo, alternadas; onde sobra espaço, são mais compridas.
  const down = (y) => Math.atan2(1, slope(y));
  const grow = (x, y, dir, side, lens, room) => {
    for (const len of lens)
      for (const open of [0.62, 0.48, 0.8, 0.36, 0.98])
        if (place({ x, y, a: dir + side * open, len, w: 6 + len * 0.13, bend: -side * 0.13 }, room)) return true;
    return false;
  };
  for (const t of twigs) {
    for (let i = 5, k = 0; i < 20; i += 3, k++) {
      const a = Math.atan2(t[i + 1][1] - t[i - 1][1], t[i + 1][0] - t[i - 1][0]);
      grow(...t[i], a, k % 2 ? 1 : -1, [44, 38, 32, 26], 1.6);
      grow(...t[i], a, k % 2 ? -1 : 1, [40, 32, 26], 1.6);
    }
    const [x, y] = t[20];
    place({ x, y, a: Math.atan2(y - t[18][1], x - t[18][0]), len: 30, w: 9, bend: 0.06 }, 1);
  }
  for (let y = 4, i = 0; y < H; y += 17, i++) grow(wave(y), y, down(y), i % 2 ? 1 : -1, [58, 50, 42, 34, 28], 1.8);
  for (let y = 9; y < H; y += 7) for (const s of [1, -1]) grow(wave(y), y, down(y), s, [44, 36, 28], 1.6);
  return shapes;
}

const f = (n) => String(Math.round(n * 10) / 10);
const toPath = (polys) => polys.map((p) => 'M' + p.map(([x, y]) => `${f(x)} ${f(y)}`).join('L') + 'z').join('');

if (process.argv.includes('--faixa')) {
  writeFileSync(
    'src/ui/willow.svg',
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><path d="${toPath(willow())}"/></svg>\n`,
  );
}

// ---------------------------------------------------------------- Ícone

const INDIGO = [31, 58, 95];
const PAPER = [250, 251, 249];
const LINE = [176, 188, 201];

/** Folha de papel com a margem impressa em índigo e um ramo de salgueiro aberto nela. */
function iconLayers() {
  const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const layers = [{ color: INDIGO, polys: [box(0, 0, 100, 100)] }];
  layers.push({ color: PAPER, polys: [box(47, 0, 100, 100)] });
  layers.push({ color: LINE, polys: [27, 42, 57, 72].map((y, i) => box(57, y, i === 3 ? 73 : 87, y + 4)) });

  const wave = (y) => 24 + 5 * Math.sin((y / 100) * TAU * 0.9 + 0.5);
  const stem = [];
  for (let y = -4; y <= 88; y += 2) stem.push([wave(y), y]);
  const sprig = [ribbon(stem, (t) => 2.6 - 1.4 * t)];
  const pairs = [[2, 1, 27], [12, -1, 27], [23, 1, 29], [34, -1, 28], [45, 1, 29], [56, -1, 26], [67, 1, 23]];
  for (const [y, side, len] of pairs)
    sprig.push(...leaf({ x: wave(y), y, a: Math.PI / 2 - side * 0.66, len, w: 9.4, bend: side * 0.12, gap: 1.3 }, 16));
  sprig.push(...leaf({ x: wave(84), y: 84, a: Math.PI / 2 + 0.05, len: 13, w: 6, bend: 0.05, gap: 1 }, 16));
  layers.push({ color: PAPER, polys: sprig });
  return layers;
}

/** Quanto de cada pixel a forma cobre (0 a 1): varredura com 8 linhas por pixel. */
function coverage(polys, size) {
  const SUB = 8;
  const k = size / 100;
  const cov = new Float32Array(size * size);
  const row = new Float32Array(size);
  for (const poly of polys) {
    for (let sy = 0; sy < size * SUB; sy++) {
      const y = (sy + 0.5) / SUB;
      const xs = [];
      for (let i = 0; i < poly.length; i++) {
        const [ax, ay] = poly[i];
        const [bx, by] = poly[(i + 1) % poly.length];
        if (ay * k <= y === by * k <= y) continue;
        xs.push((ax + ((y / k - ay) / (by - ay)) * (bx - ax)) * k);
      }
      if (!xs.length) continue;
      xs.sort((a, b) => a - b);
      row.fill(0);
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const a = Math.max(0, xs[i]);
        const b = Math.min(size, xs[i + 1]);
        for (let x = Math.floor(a); x < b; x++) row[x] += Math.min(b, x + 1) - Math.max(a, x);
      }
      const base = Math.floor(sy / SUB) * size;
      for (let x = 0; x < size; x++) cov[base + x] += row[x] / SUB;
    }
  }
  return cov;
}

function drawIcon(size) {
  const rgb = new Float32Array(size * size * 3);
  for (const { color, polys } of iconLayers()) {
    const cov = coverage(polys, size);
    for (let i = 0; i < cov.length; i++) {
      const c = Math.min(1, cov[i]);
      for (let ch = 0; ch < 3; ch++) rgb[i * 3 + ch] += (color[ch] - rgb[i * 3 + ch]) * c;
    }
  }
  return rgb;
}

// ---------------------------------------------------------------- PNG

function crc32(buf) {
  let crc = 0xffffffff;
  for (const byte of buf) {
    let c = (crc ^ byte) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function png(size, rgb) {
  const stride = size * 3 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size * 3; x++) raw[y * stride + 1 + x] = Math.round(rgb[y * size * 3 + x]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync('public/icons', { recursive: true });
for (const s of [180, 192, 512]) writeFileSync(`public/icons/icon-${s}.png`, png(s, drawIcon(s)));
