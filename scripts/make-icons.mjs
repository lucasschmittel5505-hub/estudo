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

// ---------------------------------------------------------------- Plantas das matérias

/** Forma com eixo: `half(t)` é a meia largura ao longo do comprimento. */
function pod({ x, y, a, len, half, bend = 0 }, steps = 10) {
  const side = (s) => Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps;
    const u = t * len;
    const v = bend * len * Math.sin(t * Math.PI * 0.5) ** 2 + s * half(t);
    return [x + u * Math.cos(a) - v * Math.sin(a), y + u * Math.sin(a) + v * Math.cos(a)];
  });
  return [...side(1), ...side(-1).reverse()];
}
const away = (x, y, a, d) => [x + d * Math.cos(a), y + d * Math.sin(a)];
/** Caule: a linha e a fita dela. */
function stalk(polys, spec, thick = 2) {
  const line = scroll(spec, 2);
  polys.push(ribbon(line, (t) => thick * (1 - 0.45 * t)));
  return (t) => line[Math.round(t * (line.length - 1))];
}

/** Dedaleira: a espiga de sinos, menores para cima. */
function foxglove() {
  const polys = [];
  const at = stalk(polys, { x: 93, y: 92, a: deg(-97), len: 62, curve: (t) => 0.004 + t * 0.012 }, 2.4);
  for (const [t, s, len] of [[0.42, 1, 16], [0.52, -1, 15.5], [0.64, 1, 13.5], [0.73, -1, 12], [0.83, 1, 10], [0.9, -1, 8]]) {
    const [x, y, a] = at(t);
    const dir = a + s * deg(126);
    // O sino e, depois de um corte, a boca aberta.
    polys.push(pod({ x, y, a: dir, len: len * 0.78, bend: s * 0.16, half: (u) => len * (0.06 + 0.21 * Math.sin((u * Math.PI) / 2) ** 0.7) }));
    const [mx, my] = away(x, y, dir, len * 0.85);
    const n = dir + (s * Math.PI) / 2;
    const [cx, cy] = away(mx, my, n, len * 0.16);
    polys.push(pod({ x: cx, y: cy, a: dir + s * deg(8), len: len * 0.24, half: (u) => len * 0.39 * Math.sqrt(1 - (1.3 * u - 0.42) ** 2) }, 7));
  }
  const [tx, ty, ta] = at(1);
  for (const [k, r] of [[0, 1.9], [4, 1.4]]) polys.push(dot(...away(tx, ty, ta, k), r));
  polys.push(...leaf({ x: 92, y: 87, a: deg(-170), len: 19, w: 6.5, bend: 0.22 }, 7), ...leaf({ x: 93, y: 86, a: deg(-8), len: 20, w: 6.5, bend: -0.22 }, 7));
  return polys;
}

/** Eucalipto: ramo pendente, folhas compridas em foice e os botões. */
function eucalyptus() {
  const polys = [];
  const at = stalk(polys, { x: 121, y: 42, a: deg(171), len: 58, curve: (t) => -0.004 - 0.016 * t }, 2.2);
  for (const [t, s, len] of [[0.1, -1, 27], [0.24, 1, 17], [0.32, -1, 30], [0.5, 1, 18], [0.56, -1, 29], [0.78, -1, 26], [0.8, 1, 18], [1, 1, 22]]) {
    const [x, y, a] = at(t);
    polys.push(...leaf({ x, y, a: a + s * deg(s > 0 ? 38 : 62), len, w: len * 0.27, bend: s * -0.16, gap: 0.9 }, 8));
  }
  for (const t of [0.17, 0.42, 0.66]) {
    const [x, y, a] = at(t);
    for (const k of [-24, 24]) {
      const d = a - deg(92 + k);
      const p = away(x, y, d, 5.5);
      polys.push(ribbon([[x, y], p], 1), dot(...p, 2));
    }
  }
  return polys;
}

/** Camomila: três flores em alturas diferentes e a folha rendada. */
function chamomile() {
  const polys = [];
  for (const [x, a, len, curve, r] of [[88, -92, 43, 0.004, 12.5], [90, -58, 31, 0.008, 9.5], [85, -131, 33, 0.012, 9.5]]) {
    const at = stalk(polys, { x, y: 92, a: deg(a), len, curve: () => curve }, 1.8);
    const [cx, cy, up] = at(1);
    polys.push(dot(cx, cy, r * 0.3));
    for (let i = 0; i < 12; i++) {
      const d = up + (i / 12) * 2 * Math.PI;
      polys.push(pod({ x: away(cx, cy, d, r * 0.4)[0], y: away(cx, cy, d, r * 0.4)[1], a: d, len: r * 0.6, half: (t) => r * 0.13 * Math.sin(Math.PI * (0.16 + 0.76 * t)) ** 0.6 }, 5));
    }
    for (const [t, s] of [[0.3, 1], [0.42, -1], [0.56, 1]]) {
      const [lx, ly, la] = at(t);
      const b = la + s * deg(52);
      polys.push(ribbon([[lx, ly], away(lx, ly, b, 8)], 0.9));
      for (const k of [3, 5.5]) for (const q of [-1, 1]) polys.push(ribbon([away(lx, ly, b, k), away(...away(lx, ly, b, k), b + q * deg(42), 3.4)], 0.8));
    }
  }
  return polys;
}

/** Ginkgo: folhas em leque, com o corte no meio. */
function ginkgo() {
  const polys = [];
  const at = stalk(polys, { x: 121, y: 74, a: deg(184), len: 62, curve: (t) => 0.004 + 0.012 * t }, 2.4);
  for (const [t, turn, stem, r] of [[0.2, 84, 11, 17], [0.42, -60, 4, 11], [0.62, 70, 13, 18], [1, -6, 7, 16]]) {
    const [x, y, a] = at(t);
    const d = a + deg(turn);
    const [fx, fy] = away(x, y, d, stem);
    polys.push(ribbon([[x, y], [fx, fy]], 1.1));
    // Dois lados do leque, cada um riscado em três gomos; a borda ondula.
    for (const s of [-1, 1])
      for (const [from, to] of [[4, 21], [23.5, 41], [43.5, 62]]) {
        const rim = Array.from({ length: 5 }, (_, i) => {
          const q = from + ((to - from) * i) / 4;
          return away(fx, fy, d + s * deg(q), r * (1 - 0.0022 * q + 0.03 * Math.sin(q / 4)));
        });
        polys.push([away(fx, fy, d + s * deg((from + to) / 2), r * 0.09), ...rim]);
      }
  }
  return polys;
}

/** Romã: o fruto com a coroa, aberto, com as sementes à mostra. */
function pomegranate() {
  const polys = [];
  const at = stalk(polys, { x: 121, y: 45, a: deg(192), len: 52, curve: (t) => -0.004 - 0.02 * t }, 2.4);
  for (const [t, s, len] of [[0.08, -1, 17], [0.2, 1, 15], [0.36, -1, 16], [0.62, 1, 17], [0.8, -1, 12], [0.98, 1, 17]]) {
    const [x, y, a] = at(t);
    polys.push(...leaf({ x, y, a: a + s * deg(46), len, w: len * 0.36, bend: s * 0.14 }, 7));
  }
  const [sx, sy] = at(0.5);
  const [cx, cy, r] = [sx + 2, sy + 19.5, 14.5];
  polys.push(ribbon([[sx, sy], [cx, cy - r + 1]], 1.6));
  // Casca: o círculo com uma janela em amêndoa.
  const eye = (k) => Array.from({ length: 24 }, (_, i) => {
    const q = (i / 24) * 2 * Math.PI;
    return [cx + 1 + k * 6.4 * Math.sin(q) * Math.abs(Math.sin(q)) ** 0.25, cy + 0.5 - k * 10.6 * Math.cos(q)];
  });
  polys.push(Object.assign(Array.from({ length: 32 }, (_, i) => [cx + r * Math.cos((i / 16) * Math.PI), cy + r * 0.97 * Math.sin((i / 16) * Math.PI)]), { hole: eye(1) }));
  for (const [dx, dy] of [[1, -6.6], [-1.3, -2.6], [3.3, -2.4], [1, 0.9], [-1.4, 4.4], [3.3, 4.4], [1, 7.8]]) polys.push(dot(cx + dx, cy + dy, 1.65));
  for (const k of [-34, 0, 34]) polys.push(pod({ x: cx + k * 0.09, y: cy + r - 0.5, a: deg(90 - k), len: 7, half: (t) => 2.3 * (1 - t) ** 0.7 }, 4));
  return polys;
}

/** Papoula: a flor aberta e, ao lado, a cápsula. */
function poppy() {
  const polys = [];
  const flower = stalk(polys, { x: 88, y: 92, a: deg(-106), len: 40, curve: (t) => 0.002 + 0.01 * t }, 2);
  const [fx, fy, fa] = flower(1);
  // Quatro pétalas em leque, separadas por um corte, com a borda redonda.
  for (let k = 0; k < 4; k++) {
    const rim = Array.from({ length: 11 }, (_, i) => {
      const u = i / 10;
      return away(fx, fy, fa + deg(-80 + 40 * k + 2 + 36 * u), (k % 3 ? 22 : 19) * (0.78 + 0.22 * Math.sin(Math.PI * u) ** 0.6));
    });
    polys.push([away(fx, fy, fa + deg(-60 + 40 * k), 3.6), ...rim]);
  }
  polys.push(dot(fx, fy, 1.7));
  const seed = stalk(polys, { x: 90, y: 92, a: deg(-66), len: 34, curve: () => -0.004 }, 1.8);
  const [px, py, pa] = seed(1);
  polys.push(pod({ x: px, y: py, a: pa, len: 11, half: (t) => 5 * Math.sin(Math.PI * (0.08 + 0.8 * t)) ** 0.7 }, 9));
  const [kx, ky] = away(px, py, pa, 12.2);
  polys.push(pod({ x: kx, y: ky, a: pa, len: 2.4, half: (t) => 5.2 - 1.6 * t }, 2));
  for (const [line, t, s, len] of [[flower, 0.18, -1, 22], [flower, 0.42, 1, 13], [seed, 0.12, 1, 20], [flower, 0.5, -1, 15]]) {
    const [x, y, a] = line(t);
    polys.push(...leaf({ x, y, a: a + s * deg(56), len, w: len * 0.34, bend: s * 0.2 }, 7));
  }
  return polys;
}

/** Tudo no mesmo sentido (partes que se cruzam não se anulam), menos os vãos. Medidas relativas, para o arquivo ficar pequeno. */
function compact(polys) {
  const area = (p) => p.reduce((s, [x, y], i) => s + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y, 0);
  const one = (p, way) => {
    let last = [0, 0];
    const pts = (area(p) > 0 === way ? p : [...p].reverse()).map(([x, y]) => [Math.round(x * 10), Math.round(y * 10)]);
    const num = (v) => String(v / 10).replace(/^(-?)0\./, '$1.');
    const pair = (x, y) => `${num(x)}${y < 0 ? '' : ' '}${num(y)}`;
    const steps = pts.map(([x, y]) => {
      const step = [x - last[0], y - last[1]];
      last = [x, y];
      return step;
    });
    const [first, ...rest] = steps;
    // Só o "l" do começo é preciso; os pares seguintes o repetem.
    return `M${pair(...first)}l${rest.filter(([x, y]) => x || y).map(([x, y]) => pair(x, y)).join(' ').replace(/ -/g, '-')}z`;
  };
  return polys.map((p) => one(p, true) + (p.hole ? one(p.hole, false) : '')).join('');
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
const PLANTS = { dedaleira: foxglove(), eucalipto: eucalyptus(), camomila: chamomile(), ginkgo: ginkgo(), roma: pomegranate(), papoula: poppy() };
writeFileSync(
  'src/library/plantPaths.ts',
  `/** Plantas do canto das pastas. Gerado por scripts/make-icons.mjs. */\nexport const PLANT_PATHS = {\n${Object.entries(PLANTS).map(([k, v]) => `  ${k}:\n    '${compact(v)}',`).join('\n')}\n};\n`,
);
