import { expect, it } from 'vitest';

import { pagePlace } from './openCover';

it('a capa termina onde a página começa', () => {
  expect(pagePlace(1230, 100)).toEqual({ left: 20, top: 120, width: 1190 });
});
