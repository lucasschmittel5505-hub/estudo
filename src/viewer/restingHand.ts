/**
 * A mão que escreve fica apoiada na tela entre uma letra e outra. Para o navegador ela é
 * um dedo como outro qualquer: sem isto, arrastaria a página ou faria pinça com a outra mão.
 *
 * Contato que esteve na tela junto com a caneta, ou que chegou colado nela, é mão até sair.
 * Um dedo de verdade, fora desses instantes, rola a página como sempre.
 */
import { FINGER, type Contact } from './taps';

/** Logo depois de a caneta subir, o que encosta é a mão. */
export const LANDING_MS = 250;
/** Por mais este tempo, um contato grande ainda é a mão. */
export const WIDE_MS = 1500;

export class RestingHand {
  private held = new Set<number>();

  /** A caneta tocou: tudo o que já estava na tela é mão. */
  hold(ids: number[]) {
    for (const id of ids) this.held.add(id);
  }

  /** Contatos que acabaram de descer, ou que ainda não rolaram nada. */
  look(contacts: Contact[], sinceWriting: number, landed: boolean) {
    for (const c of contacts) {
      if ((landed && sinceWriting < LANDING_MS) || (c.r > FINGER && sinceWriting < WIDE_MS)) this.held.add(c.id);
    }
  }

  /** Os que ainda estão na tela: esquece os que saíram, mesmo sem aviso. */
  keep(ids: number[]) {
    for (const id of this.held) if (!ids.includes(id)) this.held.delete(id);
  }

  /** Há mão apoiada. */
  get resting() {
    return this.held.size > 0;
  }

  clear() {
    this.held.clear();
  }
}
