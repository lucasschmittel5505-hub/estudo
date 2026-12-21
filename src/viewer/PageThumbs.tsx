/**
 * Painel de miniaturas. Só desenha as miniaturas que estão à vista, bem pequenas,
 * e libera a memória das que saem da tela.
 */
import { memo, useEffect, useRef } from 'react';

import type { PageSize, PDFDocumentProxy } from './pdfjs';

const THUMB_W = 104;

export function PageThumbs({ doc, sizes, current, onGo }: { doc: PDFDocumentProxy; sizes: PageSize[]; current: number; onGo: (i: number) => void }) {
  const listRef = useRef<HTMLDivElement>(null);

  // Mantém a página atual visível no painel.
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-thumb="${current}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [current]);

  return (
    <aside className="thumbs" aria-label="Páginas">
      <div className="thumbs-head">
        <span className="thumbs-title">Páginas</span>
        <span className="thumbs-count">
          {current + 1} de {sizes.length}
        </span>
      </div>
      <div className="thumbs-list" ref={listRef}>
        {sizes.map((s, i) => (
          <button key={i} data-thumb={i} className={i === current ? 'thumb-item on' : 'thumb-item'} onClick={() => onGo(i)} aria-label={`Ir para a página ${i + 1}`}>
            <Thumb doc={doc} index={i} size={s} />
            <span className="thumb-num">{i + 1}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}

const Thumb = memo(function Thumb({ doc, index, size }: { doc: PDFDocumentProxy; index: number; size: PageSize }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const h = (size.height / size.width) * THUMB_W;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let task: { cancel: () => void } | null = null;
    let drawn = false;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !drawn) {
          drawn = true;
          void doc.getPage(index + 1).then((page) => {
            const dpr = Math.min(2, window.devicePixelRatio || 1);
            const vp = page.getViewport({ scale: (THUMB_W / size.width) * dpr });
            canvas.width = Math.floor(vp.width);
            canvas.height = Math.floor(vp.height);
            const t = page.render({ canvas, viewport: vp });
            task = t;
            t.promise.catch(() => {
              drawn = false;
            });
          });
        } else if (!entry.isIntersecting && drawn) {
          task?.cancel();
          drawn = false;
          canvas.width = 0;
          canvas.height = 0;
        }
      },
      { rootMargin: '300px 0px' },
    );
    io.observe(canvas);
    return () => {
      io.disconnect();
      task?.cancel();
      canvas.width = 0;
      canvas.height = 0;
    };
  }, [doc, index, size]);

  return <canvas ref={ref} className="thumb-canvas" style={{ width: THUMB_W, height: h }} />;
});
