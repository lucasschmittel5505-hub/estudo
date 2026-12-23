/**
 * Painel de miniaturas. Só desenha as miniaturas que estão à vista, bem pequenas,
 * e libera a memória das que saem da tela. A imagem da página fica guardada enquanto a
 * miniatura aparece: quando as marcas mudam, só elas são desenhadas de novo.
 */
import { memo, useEffect, useRef, useState } from 'react';

import type { DocumentStore } from '../annotations/documentStore';
import { activity } from './activity';
import { Icon } from '../ui/Icon';
import { drawAnnotation, mergeHighlights } from './canvasRender';
import { releaseCanvas, renderPage, type PageSize, type PDFDocumentProxy } from './pdfjs';
import { enqueue, PRIORITY } from './renderQueue';

const THUMB_W = 104;
/** Miniaturas prontas de saída, de cada lado da página atual. */
const AROUND = 8;
/** As marcas novas entram na miniatura depois desta pausa. */
const MARKS_MS = 700;

type Props = {
  doc: PDFDocumentProxy;
  sizes: PageSize[];
  ink: DocumentStore;
  /** Muda quando anotações do arquivo passam a ser desenhadas pelo app (e não pelo pdf.js). */
  hiddenVersion: number;
  hiddenPages: ReadonlySet<number>;
  current: number;
  /** Páginas marcadas, em ordem. */
  marked: number[];
  onGo: (i: number) => void;
};

export function PageThumbs({ doc, sizes, ink, hiddenVersion, hiddenPages, current, marked, onGo }: Props) {
  const listRef = useRef<HTMLDivElement>(null);
  const [wantMarked, setWantMarked] = useState(false);
  // Sem nenhuma marcada, volta a mostrar todas.
  const onlyMarked = wantMarked && marked.length > 0;
  const isMarked = new Set(marked);

  // PDF longo: só ganha miniatura de verdade o que já passou perto da vista.
  const [seen, setSeen] = useState<ReadonlySet<number>>(() => new Set(Array.from({ length: 2 * AROUND + 1 }, (_, k) => current - AROUND + k)));
  const count = sizes.length;
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const io = new IntersectionObserver(
      (entries) => {
        const fresh = entries.filter((e) => e.isIntersecting).map((e) => Number((e.target as HTMLElement).dataset.thumb));
        if (fresh.length) setSeen((old) => (fresh.every((i) => old.has(i)) ? old : new Set([...old, ...fresh])));
      },
      { root: list, rootMargin: '600px 0px' },
    );
    for (const el of list.querySelectorAll('[data-thumb]')) io.observe(el);
    return () => io.disconnect();
  }, [count, onlyMarked]);

  // Mantém a página atual visível no painel.
  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-thumb="${current}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [current, onlyMarked]);

  return (
    <aside className="thumbs" aria-label="Páginas">
      <div className="thumbs-head">
        <span className="thumbs-title">Páginas</span>
        <span className="thumbs-count">
          {current + 1} de {sizes.length}
        </span>
      </div>
      {marked.length > 0 && (
        <div className="thumbs-filter" role="group" aria-label="Quais páginas mostrar">
          <button aria-pressed={!onlyMarked} onClick={() => setWantMarked(false)}>
            Todas
          </button>
          <button aria-pressed={onlyMarked} onClick={() => setWantMarked(true)} aria-label="Só as marcadas">
            <Icon name="bookmark" size={16} fill />
            {marked.length}
          </button>
        </div>
      )}
      <div className="thumbs-list" ref={listRef}>
        {sizes.map((s, i) => (onlyMarked && !isMarked.has(i)) ? null : (
          <button key={i} data-thumb={i} className={i === current ? 'thumb-item on' : 'thumb-item'} onClick={() => onGo(i)} aria-label={`Ir para a página ${i + 1}${isMarked.has(i) ? ', marcada' : ''}`}>
            {isMarked.has(i) && (
              <span className="thumb-mark">
                <Icon name="bookmark" size={20} fill />
              </span>
            )}
            {seen.has(i) ? (
              <Thumb doc={doc} index={i} size={s} ink={ink} hiddenVersion={hiddenVersion * 2 + (hiddenPages.has(i) ? 1 : 0)} />
            ) : (
              <span className="thumb-canvas" style={{ width: THUMB_W, height: (s.height / s.width) * THUMB_W }} />
            )}
            <span className="thumb-num">{i + 1}</span>
          </button>
        ))}
      </div>
    </aside>
  );
}

type ThumbProps = { doc: PDFDocumentProxy; index: number; size: PageSize; ink: DocumentStore; hiddenVersion: number };

const Thumb = memo(function Thumb({ doc, index, size, ink, hiddenVersion }: ThumbProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const h = (size.height / size.width) * THUMB_W;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let cancel: (() => void) | null = null;
    /** A página sem as marcas, e a conta de pontos do PDF para pixels dela. */
    let base: { image: HTMLCanvasElement; scale: number; transform: number[] } | null = null;
    let timer = 0;
    const paint = () => {
      const c2d = base && canvas.getContext('2d');
      if (!base || !c2d) return;
      const { image, scale, transform } = base;
      const [a, b, c, d, e, f] = transform;
      const toCss = (p: { x: number; y: number }) => ({ x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f });
      if (canvas.width !== image.width || canvas.height !== image.height) {
        canvas.width = image.width;
        canvas.height = image.height;
      }
      c2d.drawImage(image, 0, 0);
      for (const mark of mergeHighlights(ink.forPage(index))) {
        // Grifo multiplica: a letra continua preta por baixo.
        const light = mark.kind === 'highlight' || (mark.kind === 'ink' && mark.tool === 'highlighter');
        c2d.globalCompositeOperation = light ? 'multiply' : 'source-over';
        drawAnnotation(c2d, mark, toCss, scale);
      }
      c2d.globalCompositeOperation = 'source-over';
    };
    const clear = () => {
      cancel?.();
      cancel = null;
      window.clearTimeout(timer);
      if (base) releaseCanvas(base.image);
      base = null;
      canvas.width = 0;
      canvas.height = 0;
    };
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) clear();
        // Na fila das páginas: nunca disputa com a leitura nem com a caneta.
        else if (!cancel) {
          cancel = enqueue(
            () => (activity.isFastScroll() ? null : PRIORITY.thumb),
            async (signal) => {
              const page = await doc.getPage(index + 1);
              const dpr = Math.min(2, window.devicePixelRatio || 1);
              const scale = (THUMB_W / size.width) * dpr;
              const image = await renderPage(page, scale, signal, { background: '#ffffff' });
              if (!image) return;
              base = { image, scale, transform: page.getViewport({ scale }).transform };
              paint();
            },
          );
        }
      },
      { rootMargin: '300px 0px' },
    );
    io.observe(canvas);
    const off = ink.subscribePage(index, () => {
      if (!base) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => activity.whenFree(paint), MARKS_MS);
    });
    return () => {
      off();
      io.disconnect();
      clear();
    };
  }, [doc, index, size, ink, hiddenVersion]);

  return <canvas ref={ref} className="thumb-canvas" style={{ width: THUMB_W, height: h }} />;
});
