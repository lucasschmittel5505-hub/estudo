/**
 * O ícone do Acanto, sem dependências: uma inicial como as da Kelmscott Press, com o
 * ramo nascendo embaixo e se enrolando por trás da letra.
 *   node scripts/make-icons.mjs   gera public/icons/acanto-*.png, src/ui/acanto.svg e src/library/sprig.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const GROUND = [35, 80, 63]; // #23503f
const VINE = [143, 185, 138]; // #8fb98a
const LETTER = [246, 239, 220]; // #f6efdc

/** "A" da Goudy Bookletter 1911 (licença OFL): contornos com altura 100, centro em x = 0, topo em y = 0. */
// prettier-ignore
const GLYPH_A = [[[-38.8,99.2],[-40,99.2],[-41.2,99.2],[-42.3,99.2],[-43.5,99.2],[-44.6,99.3],[-45.7,99.3],[-46.7,99.4],
  [-47.6,99.5],[-48.5,99.5],[-49.3,99.6],[-50,99.7],[-50.8,99.7],[-51.4,99.8],[-52,99.8],[-52.5,99.9],[-52.9,99.9],
  [-53.3,100],[-53.6,100],[-53.8,100],[-53.9,100],[-55.2,99.8],[-56.1,99.3],[-56.6,98.4],[-56.8,97.1],[-56.8,96.8],
  [-56.8,96.5],[-56.8,96.2],[-56.7,96],[-56.7,95.7],[-56.6,95.5],[-56.5,95.3],[-56.4,95.1],[-56.3,94.9],
  [-56.3,94.7],[-56.2,94.5],[-56.1,94.4],[-56,94.2],[-55.9,94.1],[-55.7,94],[-55.5,93.9],[-55.3,93.8],[-55.1,93.7],
  [-55,93.7],[-54.9,93.6],[-54.8,93.6],[-54.6,93.5],[-54.3,93.5],[-54,93.4],[-53.6,93.4],[-53.4,93.3],[-53.2,93.2],
  [-53,93.2],[-52.9,93.2],[-52.6,93.1],[-52.2,93.1],[-51.8,93],[-51.3,92.9],[-50.9,92.9],[-50.7,92.9],[-50.5,92.9],
  [-48.9,92.6],[-47.6,92.2],[-46.5,91.7],[-45.5,91.2],[-44.7,90.4],[-43.9,89.2],[-43.1,87.8],[-42.4,86.1],
  [-37.3,75.1],[-32.1,63.9],[-26.6,52.6],[-21,41.2],[-12.1,24.3],[-5.6,12.1],[-1.6,4.6],[0,1.8],[0.2,1.6],
  [0.3,1.5],[0.6,1.3],[0.8,1.1],[1.6,0.6],[2.4,0.3],[3.3,0.1],[4.3,0],[6,0.3],[7.6,1.3],[9,3],[10.2,5.3],
  [30.3,52],[37.1,68.3],[41.9,80],[44.9,87.1],[46,89.6],[46.8,90.6],[47.7,91.4],[48.8,92],[50,92.5],[51.2,92.8],
  [52.4,93],[53.4,93.3],[54.4,93.4],[55.2,93.6],[55.8,94],[56.3,94.4],[56.5,95.1],[56.6,95.6],[56.7,96.1],
  [56.8,96.6],[56.8,97],[56.6,98.3],[56.1,99.2],[55.2,99.8],[53.9,100],[51.6,99.7],[50.3,99.7],[48.9,99.6],
  [47.2,99.5],[45.3,99.4],[43.4,99.3],[41.5,99.2],[39.6,99.2],[37.7,99.2],[35.5,99.2],[33.4,99.2],[31.4,99.3],
  [29.5,99.4],[27.7,99.5],[26.2,99.6],[24.8,99.7],[23.7,99.8],[22.7,99.9],[22,99.9],[21.4,100],[21.1,100],
  [19.9,99.9],[19,99.4],[18.4,98.7],[18.2,97.7],[18.2,97.3],[18.3,97],[18.3,96.7],[18.3,96.4],[18.4,96.2],
  [18.4,95.9],[18.5,95.6],[18.6,95.4],[18.7,95.2],[18.8,95],[18.8,94.8],[18.9,94.7],[18.9,94.5],[19.1,94.4],
  [19.2,94.2],[19.5,94.1],[19.7,94],[20,93.9],[20.1,93.8],[20.3,93.8],[20.5,93.7],[20.7,93.7],[21,93.6],
  [21.4,93.6],[21.8,93.5],[22.1,93.4],[22.4,93.4],[22.7,93.3],[23,93.3],[23.4,93.3],[23.8,93.2],[24.4,93.1],
  [25,93.1],[25.5,93],[26,92.9],[26.5,92.9],[27.7,92.5],[28.6,91.9],[29.2,91.1],[29.4,90.1],[29.1,88.6],
  [28.5,86],[27.5,82.3],[26,77.6],[24.3,72.4],[22.5,67.5],[20.7,62.9],[18.8,58.4],[18.4,57.8],[17.9,57.4],
  [17.2,57.2],[16.3,57.1],[-16.7,57.1],[-17.8,57.2],[-18.6,57.5],[-19.3,58],[-19.9,58.7],[-22.2,63.2],[-24.4,67.8],
  [-26.5,72.4],[-28.5,77.2],[-30.1,81.5],[-31.3,84.9],[-32,87.4],[-32.2,89],[-32.1,90.2],[-31.8,91.1],[-31.3,91.8],
  [-30.7,92.2],[-29.7,92.6],[-28.5,92.9],[-26.9,93.2],[-25.1,93.4],[-24.5,93.4],[-24,93.4],[-23.6,93.5],
  [-23.3,93.6],[-22,93.9],[-21.1,94.5],[-20.5,95.6],[-20.3,97],[-20.5,98.3],[-21.1,99.2],[-22,99.8],[-23.3,100],
  [-23.6,100],[-24.1,99.9],[-24.8,99.9],[-25.7,99.8],[-26.8,99.7],[-28.1,99.6],[-29.6,99.5],[-31.2,99.4],
  [-33,99.3],[-34.9,99.2],[-36.8,99.2]],[[13.4,49.8],[14,49.7],[14.4,49.5],[14.6,49.2],[14.7,48.7],[14.3,47.4],
  [13.3,44.7],[11.6,40.6],[9.3,35],[6.8,29.3],[4.8,24.9],[3.3,21.7],[2.3,19.8],[2,19.3],[1.7,19],[1.3,18.9],
  [0.8,18.8],[0.2,18.9],[-0.4,19.4],[-1.1,20.2],[-1.8,21.3],[-8.1,33.2],[-12.6,41.8],[-15.3,47.1],[-16.2,49.1],
  [-16.1,49.4],[-16,49.6],[-15.7,49.8],[-15.4,49.8]]];

// ---------------------------------------------------------------- Ramo e folhas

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

/**
 * Linha que se enrola: anda em passos iguais, virando conforme a curvatura
 * (1/raio, positiva para a direita). Devolve pontos com a direção em cada um.
 */
function scroll({ x, y, a, len, curve }, step = 0.8) {
  const pts = [];
  const n = Math.round(len / step);
  for (let i = 0; i <= n; i++) {
    pts.push([x, y, a]);
    a += curve(i / n) * step;
    x += Math.cos(a) * step;
    y += Math.sin(a) * step;
  }
  return pts;
}

const dot = (x, y, r) => Array.from({ length: 24 }, (_, i) => [x + r * Math.cos((i / 12) * Math.PI), y + r * Math.sin((i / 12) * Math.PI)]);
const deg = (d) => (d * Math.PI) / 180;

/** O ramo inteiro, em um quadro de 100. simple: menos folhas e maiores, para tamanhos pequenos. */
function vine(simple) {
  const polys = [];
  const thick = simple ? 3.6 : 2.6;
  /** side 1: folha para dentro da volta; -1: para fora. */
  const shoot = (line, inward, leaves) => {
    polys.push(ribbon(line, (t) => thick * (1 - 0.45 * t)));
    for (const [t, side, len] of leaves) {
      const [x, y, a] = line[Math.round(t * (line.length - 1))];
      const s = side * inward;
      polys.push(...leaf({ x, y, a: a + s * deg(side > 0 ? 42 : 32), len, w: len * (simple ? 0.54 : 0.5), bend: s * 0.2, gap: simple ? 1.6 : 1.1 }, 18));
    }
    return line[line.length - 1];
  };
  // Dois brotos nascem do mesmo ponto: um dá a volta por cima da letra e acaba em espiral...
  const root = { x: 50, y: 88.5 };
  const long = scroll({ ...root, a: deg(188), len: simple ? 150 : 186, curve: (t) => 1 / 36.5 + (!simple && t > 0.69 ? ((t - 0.69) / 0.31) ** 1.2 * 0.17 : 0) });
  const [ex, ey] = shoot(
    long,
    1,
    simple
      ? [[0.12, -1, 17], [0.27, 1, 19], [0.43, -1, 18], [0.6, 1, 19], [0.78, -1, 18], [0.99, 1, 18]]
      : [[0.07, -1, 13], [0.19, -1, 15], [0.265, 1, 16.5], [0.335, -1, 15.5], [0.4, 1, 16], [0.485, -1, 15.5], [0.6, 1, 15], [0.64, -1, 15.5]],
  );
  if (!simple) polys.push(dot(ex, ey, 2.3));
  // ...e o outro sobe pela direita ao encontro dele.
  shoot(
    scroll({ ...root, a: deg(-8), len: simple ? 42 : 49, curve: () => -1 / 36.5 }),
    -1,
    simple ? [[0.45, -1, 17], [0.98, 1, 17]] : [[0.25, -1, 13], [0.7, -1, 15], [0.99, 1, 15]],
  );
  polys.push(dot(root.x, root.y, thick * 0.75));
  return polys;
}

/** Raminho do canto das pastas, num quadro de 120 × 90: nasce embaixo à direita e se enrola. */
function sprig() {
  const polys = [];
  const line = scroll({ x: 119, y: 66, a: deg(158), len: 74, curve: (t) => 0.012 + t ** 2 * 0.11 });
  polys.push(ribbon(line, (t) => 2 * (1 - 0.5 * t)));
  for (const [t, s, len] of [[0.05, 1, 15], [0.14, -1, 15], [0.27, 1, 16], [0.36, -1, 14], [0.5, 1, 14], [0.58, -1, 12], [0.74, -1, 11]]) {
    const [x, y, a] = line[Math.round(t * (line.length - 1))];
    polys.push(...leaf({ x, y, a: a + s * deg(s > 0 ? 44 : 38), len, w: len * 0.5, bend: s * 0.2, gap: 1 }, 7));
  }
  const [ex, ey] = line[line.length - 1];
  return [...polys, dot(ex, ey, 1.7)];
}

function letter(size, cx, top) {
  const k = size / 100;
  return GLYPH_A.map((ring) => ring.map(([x, y]) => [cx + x * k, top + y * k]));
}

/** Camadas de baixo para cima. halo: contorno na cor do fundo que separa a letra do ramo, como no corte da madeira. */
function layers(simple) {
  const a = simple ? letter(60, 50, 20) : letter(53, 50, 22.5);
  const ground = [[[0, 0], [100, 0], [100, 100], [0, 100]]];
  return [
    { color: GROUND, polys: ground },
    { color: VINE, polys: vine(simple) },
    { color: GROUND, polys: a.slice(0, 1), stroke: simple ? 5 : 3.4 },
    { color: GROUND, polys: a.slice(0, 1) },
    { color: LETTER, polys: a, together: true },
  ];
}

/** Contorno grosso de um polígono, em gomos com cantos redondos. */
function outline(poly, width) {
  const out = [];
  poly.forEach((p, i) => {
    const q = poly[(i + 1) % poly.length];
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.01) out.push(ribbon([p, q], width));
    out.push(dot(p[0], p[1], width / 2));
  });
  return out;
}

const toPolys = (l) => (l.stroke ? l.polys.flatMap((p) => outline(p, l.stroke)) : l.polys);

function svg() {
  const n = (v) => +v.toFixed(1);
  const hex = (c) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  const d = (polys) => polys.map((p) => `M${p.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}Z`).join('');
  const body = layers(false).map((l) =>
    l.stroke
      ? `<path d="${d(l.polys)}" fill="none" stroke="${hex(l.color)}" stroke-width="${l.stroke}" stroke-linejoin="round"/>`
      : l.together
        ? `<path d="${d(l.polys)}" fill="${hex(l.color)}" fill-rule="evenodd"/>`
        : `<path d="${d(l.polys)}" fill="${hex(l.color)}"/>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body.join('')}</svg>\n`;
}

// ---------------------------------------------------------------- Pixels

/** Quanto de cada pixel a forma cobre (0 a 1): varredura com 8 linhas por pixel. */
function coverage(polys, size, together) {
  const SUB = 8;
  const k = size / 100;
  const cov = new Float32Array(size * size);
  const row = new Float32Array(size);
  // together: os contornos valem juntos (o vão do A fica aberto); senão, cada um é uma forma cheia.
  for (const shape of together ? [polys] : polys.map((p) => [p])) {
    const ys = shape.flat().map((p) => p[1] * k * SUB);
    const [lo, hi] = ys.reduce(([a, b], y) => [Math.min(a, y), Math.max(b, y)], [Infinity, 0]);
    for (let sy = Math.max(0, Math.floor(lo)); sy < Math.min(size * SUB, hi + 1); sy++) {
      const y = (sy + 0.5) / SUB;
      const xs = [];
      for (const poly of shape) {
        for (let i = 0; i < poly.length; i++) {
          const [ax, ay] = poly[i];
          const [bx, by] = poly[(i + 1) % poly.length];
          if (ay * k <= y === by * k <= y) continue;
          xs.push((ax + ((y / k - ay) / (by - ay)) * (bx - ax)) * k);
        }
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

/** zoom < 1: desenho menor no centro, para o sistema poder recortar as bordas (maskable). */
function drawIcon(size, { simple = false, zoom = 1 } = {}) {
  const rgb = new Float32Array(size * size * 3);
  layers(simple).forEach((l, i) => {
    const fit = i === 0 ? (p) => p : (p) => p.map(([x, y]) => [50 + (x - 50) * zoom, 50 + (y - 50) * zoom]);
    const cov = coverage(toPolys(l).map(fit), size, l.together);
    for (let j = 0; j < cov.length; j++) {
      const c = Math.min(1, cov[j]);
      for (let ch = 0; ch < 3; ch++) rgb[j * 3 + ch] += (l.color[ch] - rgb[j * 3 + ch]) * c;
    }
  });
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
const save = (name, size, options) => writeFileSync(`public/icons/acanto-${name}.png`, png(size, drawIcon(size, options)));
save('64', 64, { simple: true });
save('180', 180);
save('192', 192);
save('512', 512);
save('recorte-512', 512, { zoom: 0.84 });
writeFileSync('src/ui/acanto.svg', svg());
const sprigPath = sprig().map((p) => `M${p.map(([x, y]) => `${+x.toFixed(1)} ${+y.toFixed(1)}`).join('L')}Z`).join('');
writeFileSync('src/library/sprig.ts', `/** Raminho das pastas. Gerado por scripts/make-icons.mjs. */\nexport const SPRIG =\n  '${sprigPath}';\n`);
