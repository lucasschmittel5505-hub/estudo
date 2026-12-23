import { memo } from 'react';

import { BANDS, baseline, COVER, COVER_SPRIG, LABEL, SPINE } from '../notebook/cover';
import { titleLayout } from '../notebook/coverTitle';
import { SPRIG } from './sprig';

const LABEL_BOX = { x: LABEL.x, y: LABEL.y, width: LABEL.w, height: LABEL.h };
const RULE_BOX = { x: LABEL.x + LABEL.rule, y: LABEL.y + LABEL.rule, width: LABEL.w - 2 * LABEL.rule, height: LABEL.h - 2 * LABEL.rule };

/** A capa de um caderno na tela, sempre com o nome de agora. O desenho é o mesmo da capa do PDF. */
export const NotebookCover = memo(function NotebookCover({ color, title }: { color: string; title: string }) {
  const layout = titleLayout(title);
  return (
    <svg className="book" viewBox={`0 0 ${COVER.width} ${COVER.height}`} preserveAspectRatio="none" style={{ color }} aria-hidden="true">
      <path fill="currentColor" d={`M0 0h${COVER.width}v${COVER.height}H0z`} />
      <path className="book-spine" d={`M0 0h${SPINE}v${COVER.height}H0z`} />
      <path className="book-bands" d={BANDS.map((y) => `M0 ${y}h${SPINE}m0 3h-${SPINE}`).join('')} />
      <path className="folder-sprig" d={SPRIG} transform={`translate(${COVER_SPRIG.x} ${COVER_SPRIG.y}) scale(${COVER_SPRIG.scale})`} />
      <rect className="book-label" {...LABEL_BOX} />
      <rect className="book-rule" {...RULE_BOX} />
      <g className="book-title" fontSize={layout.size}>
        {layout.lines.map((line, i) => (
          <text key={i} x={LABEL.x + LABEL.w / 2} y={baseline(layout, i)}>
            {line}
          </text>
        ))}
      </g>
    </svg>
  );
});
