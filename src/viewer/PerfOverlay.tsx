/**
 * Diagnóstico de fluidez (Ajustes > Mostrar fluidez): quadros por segundo, o pior
 * quadro e quantos pontos por segundo a caneta manda. Só roda quando ligado.
 */
import { useEffect, useState } from 'react';

type Stats = { fps: number; worst: number; pen: number; batch: number };

export function PerfOverlay() {
  const [stats, setStats] = useState<Stats>({ fps: 0, worst: 0, pen: 0, batch: 0 });

  useEffect(() => {
    let frames = 0;
    let worst = 0;
    let last = performance.now();
    let windowStart = last;
    let points = 0;
    let events = 0;
    let raf = 0;
    const tick = (now: number) => {
      frames++;
      worst = Math.max(worst, now - last);
      last = now;
      if (now - windowStart >= 1000) {
        const secs = (now - windowStart) / 1000;
        setStats({ fps: Math.round(frames / secs), worst: Math.round(worst), pen: Math.round(points / secs), batch: events ? points / events : 0 });
        frames = 0;
        worst = 0;
        points = 0;
        events = 0;
        windowStart = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'pen' && e.pointerType !== 'mouse') return;
      const n = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents().length || 1 : 1;
      points += n;
      events++;
    };
    window.addEventListener('pointermove', onMove, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', onMove, { capture: true });
    };
  }, []);

  return (
    <div className="perf" aria-hidden="true">
      <span>{stats.fps} quadros/s</span>
      <span>pior {stats.worst} ms</span>
      <span>caneta {stats.pen} pts/s</span>
      <span>{stats.batch ? stats.batch.toFixed(1) : '–'} por evento</span>
    </div>
  );
}
