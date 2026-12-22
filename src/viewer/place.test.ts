import { describe, expect, it } from 'vitest';

import { keepCenter, pageShown, type Layout } from './place';

const layout = (width: number, zoom: number): Layout => {
  const scale = (width / 615) * zoom;
  const tops = Array.from({ length: 10 }, (_, i) => 10 + i * 852);
  return { scale, tops, maxW: 595, contentW: 615 * scale, contentH: 8530 * scale };
};

describe('lugar da leitura', () => {
  it('depois de "Ir para", a página é a pedida, e não a de cima', () => {
    const l = layout(1180, 1);
    expect(pageShown(l, (l.tops[6] - 5) * l.scale, 820)).toBe(6);
  });

  it('girar com zoom mantém o centro, e girar de volta devolve o mesmo lugar', () => {
    const [wide, tall] = [layout(1180, 1.73), layout(820, 1.73)];
    const was = { left: 500, top: 9000, w: 1180, h: 820, pad: 52 };
    const at = keepCenter(wide, was, tall, { w: 820, h: 1180, pad: 52 });
    expect((at.left + 410) / tall.contentW).toBeCloseTo((500 + 590) / wide.contentW, 5);
    expect((at.top + 590 - 52) / tall.scale).toBeCloseTo((9000 + 410 - 52) / wide.scale, 5);
    const back = keepCenter(tall, { ...at, w: 820, h: 1180, pad: 52 }, wide, was);
    expect(back.left).toBeCloseTo(500, 5);
    expect(back.top).toBeCloseTo(9000, 5);
  });
});
