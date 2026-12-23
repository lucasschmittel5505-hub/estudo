/**
 * Fila do trabalho pesado do leitor (imagens das páginas, texto, miniaturas): uma
 * tarefa por vez, a mais urgente primeiro, e nenhuma começa durante um gesto.
 */
import { activity } from './activity';

type Job = {
  /** Menor = mais urgente; null = ainda não é hora (espera a rolagem parar). */
  priority: () => number | null;
  run: (signal: AbortSignal) => Promise<unknown>;
  dead: boolean;
};

export const PRIORITY = { quick: 0, sharp: 1, detail: 2, near: 3, text: 5, thumb: 6 } as const;

/** Uma tarefa que não responde neste tempo deixa as outras passarem. */
const STUCK_MS = 20_000;

let jobs: Job[] = [];
let current: { job: Job; ac: AbortController; priority: number } | null = null;
let pumpQueued = false;

function pump() {
  pumpQueued = false;
  jobs = jobs.filter((j) => !j.dead);
  let best: Job | null = null;
  let bestP = Infinity;
  for (const j of jobs) {
    const p = j.priority();
    if (p !== null && p < bestP) {
      best = j;
      bestP = p;
    }
  }
  if (!best) return;
  if (current) {
    // Página à vista ainda em branco: interrompe o que é menos urgente (volta à fila).
    if (bestP === PRIORITY.quick && current.priority >= PRIORITY.near) current.ac.abort();
    return;
  }
  if (activity.busy()) {
    activity.whenFree(kickQueue);
    return;
  }
  const job = best;
  jobs = jobs.filter((j) => j !== job);
  const ac = new AbortController();
  const mine = { job, ac, priority: bestP };
  current = mine;
  let watch: ReturnType<typeof setTimeout> | undefined;
  const leave = () => {
    clearTimeout(watch);
    if (current !== mine) return;
    current = null;
    if (ac.signal.aborted && !job.dead) jobs.push(job);
    kickQueue();
  };
  // Cancelada, a vez passa na hora: com o PDF fechado no meio, o pdf.js nunca responde, e
  // esperar por ele deixaria em branco as páginas de todas as abas.
  ac.signal.addEventListener('abort', leave);
  const check = () => {
    if (activity.busy() || globalThis.document?.visibilityState === 'hidden') watch = setTimeout(check, STUCK_MS);
    else leave();
  };
  watch = setTimeout(check, STUCK_MS);
  void job.run(ac.signal).then(leave, leave);
}

/** Reavalia a fila (mudou a rolagem, a página principal...). */
export function kickQueue() {
  if (pumpQueued) return;
  pumpQueued = true;
  queueMicrotask(pump);
}
activity.onSettle(kickQueue);

/** Põe uma tarefa na fila; devolve a função que a cancela. */
export function enqueue(priority: Job['priority'], run: Job['run']): () => void {
  const job: Job = { priority, run, dead: false };
  jobs.push(job);
  kickQueue();
  return () => {
    job.dead = true;
    if (current?.job === job) current.ac.abort();
  };
}
