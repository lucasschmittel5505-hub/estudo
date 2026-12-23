let last = 0;
/** Número de cada mudança guardada: sempre cresce, também entre uma abertura do app e outra. */
export const nextRevision = () => (last = Math.max(Date.now(), last + 1));
