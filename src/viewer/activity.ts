/**
 * O que a mão está fazendo agora (caneta, pinça, rolagem). Fica fora do React: serve
 * para o trabalho pesado (pdf.js, texto, miniaturas) esperar enquanto há um gesto.
 */
type Fn = () => void;

/** Entre uma letra e outra a caneta sobe por instantes: só conta como livre depois disto. */
const REST_MS = 350;
/** Sem rolar por este tempo, a página está parada. */
const SETTLE_MS = 140;
/** Pixels por milissegundo a partir dos quais a rolagem é "rápida". */
const FAST = 2.2;

let penDown = false;
let pinching = false;
let lastPenUp = -Infinity;
/** Última vez que a caneta (não o dedo) escreveu, e que um toque fechou um menu. */
let writing = false;
let lastWriting = -Infinity;
let lastDismiss = -Infinity;
let waiting: Fn[] = [];
let waitTimer: ReturnType<typeof setTimeout> | undefined;
let speed = 0;
let lastTop = 0;
let lastScroll = -Infinity;
let settleTimer: ReturnType<typeof setTimeout> | undefined;
const settleListeners = new Set<Fn>();
const penListeners = new Set<(down: boolean) => void>();
const cancelListeners = new Set<Fn>();
const interruptListeners = new Set<Fn>();

const busy = () => penDown || pinching || performance.now() - lastPenUp < REST_MS;

function release() {
  waitTimer = undefined;
  if (busy()) {
    if (!penDown && !pinching) waitTimer = setTimeout(release, REST_MS);
    return;
  }
  const run = waiting;
  waiting = [];
  for (const fn of run) fn();
}
function scheduleRelease() {
  clearTimeout(waitTimer);
  waitTimer = setTimeout(release, penDown || pinching ? REST_MS : Math.max(0, lastPenUp + REST_MS - performance.now()) + 5);
}

export const activity = {
  /** Há traço ou pinça em andamento (ou a caneta acabou de subir). */
  busy,
  isPenDown: () => penDown,
  isPinching: () => pinching,
  /** finger: é o dedo desenhando, e não a caneta. */
  penStart(finger = false) {
    penDown = true;
    writing = !finger;
    penListeners.forEach((fn) => fn(true));
  },
  penEnd() {
    if (!penDown) return;
    penDown = false;
    lastPenUp = performance.now();
    if (writing) lastWriting = lastPenUp;
    writing = false;
    penListeners.forEach((fn) => fn(false));
    scheduleRelease();
  },
  /** Há quanto tempo a caneta deixou a tela (0: está nela). */
  sinceWriting: () => (writing ? 0 : performance.now() - lastWriting),
  noteDismiss() {
    lastDismiss = performance.now();
  },
  dismissedRecently: () => performance.now() - lastDismiss < 400,
  setPinching(v: boolean) {
    pinching = v;
    if (!v) scheduleRelease();
  },
  /** Roda agora se a mão estiver livre; senão, assim que ficar. */
  whenFree(fn: Fn) {
    if (!busy()) fn();
    else {
      waiting.push(fn);
      if (!penDown && !pinching && !waitTimer) scheduleRelease();
    }
  },
  noteScroll(top: number) {
    const now = performance.now();
    const dt = now - lastScroll;
    // Depois de uma pausa (ou num salto), um evento só não diz a velocidade.
    const v = Math.abs(top - lastTop) / Math.max(8, Math.min(dt, 100));
    speed = dt > 200 ? v : speed * 0.6 + v * 0.4;
    lastTop = top;
    lastScroll = now;
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      speed = 0;
      settleListeners.forEach((fn) => fn());
    }, SETTLE_MS);
  },
  scrolledRecently: (ms: number) => performance.now() - lastScroll < ms,
  isFastScroll: () => speed > FAST && performance.now() - lastScroll < SETTLE_MS,
  onSettle(fn: Fn) {
    settleListeners.add(fn);
    return () => void settleListeners.delete(fn);
  },
  onPen(fn: (down: boolean) => void) {
    penListeners.add(fn);
    return () => void penListeners.delete(fn);
  },
  /** Sair do PDF ou do app: encerra (e guarda) o gesto em andamento. */
  interrupt: () => interruptListeners.forEach((fn) => fn()),
  onInterrupt(fn: Fn) {
    interruptListeners.add(fn);
    return () => void interruptListeners.delete(fn);
  },
  /** A pinça tomou o gesto de quem desenhava com o dedo. */
  cancelFinger: () => cancelListeners.forEach((fn) => fn()),
  onCancelFinger(fn: Fn) {
    cancelListeners.add(fn);
    return () => void cancelListeners.delete(fn);
  },
};
