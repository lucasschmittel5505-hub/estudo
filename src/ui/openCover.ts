/**
 * Abrir um PDF: a capa tocada cresce até o lugar da página e fica ali, no lugar da espera,
 * até a página de verdade aparecer. É uma cópia pequena da capa, que só muda de tamanho:
 * o PDF continua abrindo por baixo no mesmo ritmo, e qualquer toque a tira da frente.
 */
const GROW_MS = 200;
const FADE_MS = 120;
/** Página que demora (vindo da internet): a capa sai e fica o aviso de abertura. */
const WAIT_MS = 900;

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
  let done = false;
  const leave = (fade: boolean) => {
    if (done) return;
    done = true;
    removeEventListener('pointerdown', now, true);
    if (!fade) return sheet.remove();
    sheet.animate({ opacity: [1, 0] }, { duration: FADE_MS, fill: 'forwards' }).onfinish = () => sheet.remove();
  };
  const now = () => leave(false);
  addEventListener('pointerdown', now, true);

  const step = () => {
    if (done) return;
    const age = performance.now() - start;
    if (age > WAIT_MS || (age > GROW_MS && document.querySelector('.page[data-drawn]'))) return leave(true);
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
  // Com o app escondido não há quadros: não deixa a cópia para trás.
  setTimeout(() => leave(false), WAIT_MS + 600);
}
