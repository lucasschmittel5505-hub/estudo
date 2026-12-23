import { expect, it } from 'vitest';

import { LABEL, layoutTitle, LINE } from './cover';

const widthOf = (t: string, size: number) => t.length * size * 0.48;
const fits = (title: string) => {
  const { size, lines } = layoutTitle(title, widthOf);
  expect(lines.length * size * LINE).toBeLessThanOrEqual(LABEL.h - 2 * LABEL.pad);
  for (const l of lines) expect(widthOf(l, size)).toBeLessThanOrEqual(LABEL.w - 2 * LABEL.pad);
  return { size, lines };
};

it('nome curto sai grande, numa linha', () => {
  expect(fits('Cardio')).toEqual({ size: 12, lines: ['Cardio'] });
});

it('nome médio muda de linha entre palavras', () => {
  const { lines } = fits('Semiologia do aparelho respiratório');
  expect(lines.length).toBeGreaterThan(1);
  expect(lines.join(' ')).toBe('Semiologia do aparelho respiratório');
});

it('nome enorme, ou uma palavra só que não cabe, termina em reticências sem sair da etiqueta', () => {
  expect(fits('Anotações de clínica médica do internato com casos, provas, resumos, condutas e tudo o mais que couber aqui dentro').lines.at(-1)).toMatch(/…$/);
  expect(fits('Otorrinolaringologiaeoftalmologia').lines).toHaveLength(1);
  expect(fits('').lines).toEqual([]);
});
