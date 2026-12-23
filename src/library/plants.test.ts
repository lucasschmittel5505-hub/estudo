import { expect, it } from 'vitest';

import { guessPlant, plantOf, plantPath, PLANTS } from './plants';

it('a planta sai do nome da pasta, com ou sem acento, no começo das palavras', () => {
  expect(guessPlant('Cardiologia')).toBe('dedaleira');
  expect(guessPlant('02 - PNEUMOLOGIA')).toBe('eucalipto');
  expect(guessPlant('Módulo do coração')).toBe('dedaleira');
  expect(guessPlant('Clínica_Cirúrgica')).toBe('papoula');
  expect(guessPlant('Dor')).toBe('papoula');
  for (const n of ['Dormitório', 'Aula 01', 'Dermatologia', '']) expect(guessPlant(n)).toBe('ramo');
});

it('a escolha vale mais que o nome, e uma escolha desconhecida é ignorada', () => {
  const folder = { id: 'a', name: 'Cardiologia' };
  expect(plantOf({ a: 'ramo' }, folder)).toBe('ramo');
  expect(plantOf({ a: 'girassol' }, folder)).toBe('dedaleira');
});

it('todas têm desenho, dentro da pasta', () => {
  for (const { id } of PLANTS) expect(plantPath(id)).toMatch(/^M[\d.]/);
});
