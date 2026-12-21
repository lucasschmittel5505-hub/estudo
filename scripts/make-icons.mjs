// Gera os ícones PNG do app (sem dependências): fundo azul, folha branca,
// uma faixa de marca-texto amarela e três linhas de texto.
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

function crc32(buf) {
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    let c = (crc ^ buf[n]) & 0xff;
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

function png(size, pixel) {
  const row = size * 4 + 1;
  const raw = Buffer.alloc(row * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const [r, g, b] = pixel(x / size, y / size);
      const o = y * row + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const blue = [37, 99, 235];
const white = [255, 255, 255];
const ink = [148, 163, 184];
const yellow = [253, 224, 71];

function icon(u, v) {
  const inPage = u > 0.24 && u < 0.76 && v > 0.18 && v < 0.82;
  if (!inPage) return blue;
  const lines = [0.36, 0.5, 0.64];
  for (const [i, ly] of lines.entries()) {
    const right = i === 2 ? 0.56 : 0.66;
    if (u > 0.33 && u < right && Math.abs(v - ly) < 0.022) return ink;
    if (i === 1 && u > 0.3 && u < 0.7 && Math.abs(v - ly) < 0.05) return yellow;
  }
  return white;
}

mkdirSync('public/icons', { recursive: true });
for (const s of [180, 192, 512]) writeFileSync(`public/icons/icon-${s}.png`, png(s, icon));
