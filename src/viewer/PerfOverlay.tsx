/**
 * Diagnóstico de fluidez (Ajustes > Mostrar fluidez): quadros por segundo, pontos por
 * segundo da caneta e quanto demora do toque até o desenho. Só roda quando ligado.
 */
import { useEffect, useState } from 'react';

type Stats = { fps: number; worst: number; pen: number; batch: number; delay: number; delayMax: number; predicts: boolean };

export function PerfOverlay() {
  const [stats, setStats] = useState<Stats>({ fps: 0, worst: 0, pen: 0, batch: 0, delay: 0, delayMax: 0, predicts: false });

  useEffect(() => {
    let frames = 0;
    let worst = 0;
    let last = performance.now();
    let windowStart = last;
    let points = 0;
    let events = 0;
    let raf = 0;
    let delays: number[] = [];
    let predicts = false;
    /** Momento do último ponto que ainda não apareceu na tela. */
    let pending = 0;
    // Mensagem depois do quadro: o mais perto que dá para chegar de "já foi desenhado".
    const painted = new MessageChannel();
    painted.port1.onmessage = () => {
      if (pending) delays.push(performance.now() - pending);
      pending = 0;
    };
    const tick = (now: number) => {
      if (pending) painted.port2.postMessage(0);
      frames++;
      worst = Math.max(worst, now - last);
      last = now;
      if (now - windowStart >= 1000) {
        const secs = (now - windowStart) / 1000;
        setStats((s) => ({
          fps: Math.round(frames / secs),
          worst: Math.round(worst),
          pen: Math.round(points / secs),
          batch: events ? points / events : 0,
          // Sem traço neste segundo, mantém a última medida (dá tempo de ler).
          delay: delays.length ? delays.reduce((a, b) => a + b, 0) / delays.length : s.delay,
          delayMax: delays.length ? Math.max(...delays) : s.delayMax,
          predicts: predicts || s.predicts,
        }));
        frames = worst = points = events = 0;
        delays = [];
        windowStart = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const onMove = (e: PointerEvent) => {
      if ((e.pointerType !== 'pen' && e.pointerType !== 'mouse') || !e.buttons) return;
      points += typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents().length || 1 : 1;
      events++;
      pending = e.timeStamp;
      if (!predicts && typeof e.getPredictedEvents === 'function') predicts = e.getPredictedEvents().length > 0;
    };
    window.addEventListener('pointermove', onMove, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(raf);
      painted.port1.close();
      window.removeEventListener('pointermove', onMove, { capture: true });
    };
  }, []);

  return (
    <div className="perf" aria-hidden="true">
      <span>{stats.fps} quadros/s</span>
      <span>pior {stats.worst} ms</span>
      <span>
        caneta {stats.pen} pts/s, {stats.batch ? stats.batch.toFixed(1) : '–'} por evento
      </span>
      <span>
        até o desenho {Math.round(stats.delay)} ms (pior {Math.round(stats.delayMax)})
      </span>
      <span>previsão {stats.predicts ? 'sim' : 'não'}</span>
    </div>
  );
}
