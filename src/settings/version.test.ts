import { expect, test } from 'vitest';

import { versionLabel } from './version';

test('mostra a versão em testes e a definitiva', () => {
  expect(versionLabel('1.0.0-beta.1')).toBe('Versão 1.0, em testes (1)');
  expect(versionLabel('1.0.0-beta.12')).toBe('Versão 1.0, em testes (12)');
  expect(versionLabel('1.0.0')).toBe('Versão 1.0');
  expect(versionLabel('1.0.1')).toBe('Versão 1.0.1');
});
