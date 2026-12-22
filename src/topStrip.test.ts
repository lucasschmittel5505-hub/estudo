/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// A cor do topo do iPad depende deste elemento nunca mudar (docs/identidade.md).
describe('#topo', () => {
  const html = readFileSync('index.html', 'utf8');
  const css = readFileSync('src/styles.css', 'utf8');

  it('fica no index.html, antes e fora do #root', () => {
    expect(html.match(/<div id="topo" aria-hidden="true"><\/div>\s*<div id="root"><\/div>/)).not.toBeNull();
  });

  it('usa a mesma cor de fundo das telas, clara e escura', () => {
    const [light, dark] = [...css.matchAll(/--bg: (#\w+)/g)].map((m) => m[1]);
    expect([...html.matchAll(/background-color: (#\w+)/g)].map((m) => m[1])).toEqual([light, dark]);
    expect([...html.matchAll(/theme-color" content="(#\w+)/g)].map((m) => m[1])).toEqual([light, dark]);
  });

  it('nenhum código nem estilo do app mexe nele', () => {
    const files = readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => /\.(tsx?|css)$/.test(f) && !/\.test\./.test(f));
    const touching = files.filter((f) => /['"`#]topo\b/.test(readFileSync(`src/${f}`, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')));
    expect(touching).toEqual([]);
  });
});
