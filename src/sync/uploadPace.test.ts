import { describe, expect, it } from 'vitest';

import { UPLOAD_MAX_WAIT_MS, uploadDelay, uploadIdle } from './uploadPace';

describe('ritmo de envio', () => {
  it('PDF leve vai logo; pesado espera mais', () => {
    expect(uploadIdle(1e6)).toBe(3000);
    expect(uploadIdle(200e6)).toBe(8000);
    expect(uploadIdle(18e6)).toBeGreaterThan(3000);
    expect(uploadIdle(18e6)).toBeLessThan(8000);
  });

  it('escrever sem parar não adia o envio para sempre', () => {
    expect(uploadDelay(3000, 1000, 1000)).toBe(3000);
    expect(uploadDelay(3000, 0, UPLOAD_MAX_WAIT_MS - 500)).toBe(500);
    expect(uploadDelay(3000, 0, UPLOAD_MAX_WAIT_MS + 9000)).toBe(0);
  });
});
