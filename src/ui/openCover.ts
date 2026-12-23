/**
 * Abrir um PDF: a capa tocada cresce até o lugar da página e fica ali, no lugar da espera,
 * até a página de verdade aparecer. É uma cópia pequena da capa, que só muda de tamanho:
 * o PDF continua abrindo por baixo no mesmo ritmo, e qualquer toque a tira da frente.
 */
const GROW_MS = 200;
const FADE_MS = 120;
/** Página que demora (vindo da internet): a capa fica, com a rodinha por cima. */
const SPIN_MS = 600;
/** Página que aparece antes disto já estava pronta. */
const READY_MS = 80;
/** Algo deu muito errado: a capa não pode ficar para sempre. */
const WAIT_MS = 60_000;

/** Onde a página fica no leitor com o zoom normal: a mesma conta do ReaderScreen, para uma folha A4. */
export function pagePlace(deskWidth: number, deskTop: number) {
  const scale = deskWidth / (595 + 20);
  return { left: 10 * scale, top: deskTop + 10 * scale, width: 595 * scale };
}

/** barOnTop: a barra de ferramentas está em cima, e a página começa abaixo dela. */
export function openCover(cover: HTMLElement | null, { night, barOnTop }: { night: boolean; barOnTop: boolean }): void {
  if (!cover?.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const from = cover.getBoundingClientRect();
  // Na lista a capa é um selo: crescer de tão pequeno seria só um salto.
  if (from.width < 80) return;
  document.querySelector('.opening-cover')?.remove();
  const sheet = cover.cloneNode(true) as HTMLElement;
  sheet.classList.add('opening-cover');
  if (night) sheet.replaceChildren();
  sheet.classList.toggle('night', night);
  // O leitor ainda nem existe: o topo da página sai da mesma medida que ele usa.
  sheet.style.top = `calc(var(--bar-h) + ${barOnTop ? 64 : 0}px)`;
  document.body.append(sheet);
  const to = pagePlace(innerWidth, sheet.offsetTop);
  Object.assign(sheet.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px`, height: `${from.height}px` });
  const end = `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${to.width / from.width})`;
  sheet.animate({ transform: ['none', end] }, { duration: GROW_MS, easing: 'cubic-bezier(0.2, 0.7, 0.2, 1)', fill: 'forwards' });

  const start = performance.now();
  let spinning = false;
  let done = false;
  const leave = (fade: boolean) => {
    if (done) return;
    done = true;
    removeEventListener('pointerdown', now, true);
    document.removeEventListener('visibilitychange', hidden);
    document.querySelector('.opening-spinner')?.remove();
    if (!fade) return sheet.remove();
    sheet.animate({ opacity: [1, 0] }, { duration: FADE_MS, fill: 'forwards' }).onfinish = () => sheet.remove();
  };
  const now = () => leave(false);
  addEventListener('pointerdown', now, true);

  const step = () => {
    if (done) return;
    const age = performance.now() - start;
    // Aba que estava aberta por trás: a página já está aí, e a capa só ficaria na frente dela.
    if (age < READY_MS && document.querySelector('.page[data-drawn]')) return leave(false);
    // De volta à biblioteca, ou com a mensagem de erro nele, não há o que esperar.
    const over = !!document.querySelector('.library') || document.querySelector('.reader [data-failed]');
    if (age > WAIT_MS || (age > GROW_MS && (over || document.querySelector('.page[data-drawn]')))) return leave(true);
    if (age > SPIN_MS && !spinning) {
      spinning = true;
      const spinner = document.createElement('div');
      spinner.className = 'spinner opening-spinner';
      sheet.after(spinner);
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  // Com o app escondido não há quadros: não deixa a cópia para trás.
  const hidden = () => document.visibilityState === 'hidden' && leave(false);
  document.addEventListener('visibilitychange', hidden);
}
