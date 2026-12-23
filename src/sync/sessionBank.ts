/**
 * PDFs das abas que saíram da frente há pouco, ainda abertos: voltar a eles não relê nada
 * do aparelho nem abre o PDF de novo. O que foi escrito já está gravado quando a sessão
 * entra aqui, então deixar uma sair (por espaço ou aba fechada) nunca perde anotação.
 */
import { HEAVY_BYTES, type DocumentSession } from './documentSession';

/** Quantos ficam abertos além do que está na tela, e quanto todos juntos podem ocupar. */
const MAX_PARKED = 3;
const MAX_BYTES = 400 * 1024 ** 2;

type Parked<Doc> = { id: string; session: DocumentSession<Doc> };

export class SessionBank<Doc> {
  /** Da mais antiga à mais recente. */
  private parked: Parked<Doc>[] = [];
  /** A que está na tela. */
  private front: DocumentSession<Doc> | null = null;
  /** Aba sendo fechada: a sessão dela não fica. */
  private leaving = new Set<string>();

  constructor(
    private maxParked = MAX_PARKED,
    private maxBytes = MAX_BYTES,
  ) {}

  /** A sessão deste PDF, sem tirá-la daqui: para a tela já nascer com ele. */
  peek(id: string): DocumentSession<Doc> | null {
    const found = this.parked.find((p) => p.id === id)?.session;
    return found?.reusable ? found : null;
  }

  has = (id: string) => this.parked.some((p) => p.id === id);

  /** Entrega a sessão a quem vai mostrá-la. null: é preciso abrir o PDF. */
  take(id: string): DocumentSession<Doc> | null {
    this.leaving.delete(id);
    const at = this.parked.findIndex((p) => p.id === id);
    if (at < 0) return null;
    const [{ session }] = this.parked.splice(at, 1);
    if (session.reusable) return session;
    session.close();
    return null;
  }

  /** Esta é a que está na tela agora; quando se souber o tamanho dela, abre espaço. */
  show(session: DocumentSession<Doc>) {
    this.front = session;
    void session.ready.then(() => this.trim());
  }

  /** A aba deste PDF vai fechar. */
  forget(id: string) {
    this.leaving.add(id);
    this.drop((p) => p.id === id);
  }

  /** Recebe a sessão que saiu da tela. */
  park(id: string, session: DocumentSession<Doc>) {
    if (this.front === session) this.front = null;
    if (this.leaving.delete(id)) return session.close();
    this.drop((p) => p.id === id && p.session !== session);
    if (!session.reusable) return session.close();
    session.park();
    // Ainda abrindo: só depois se sabe o tamanho.
    if (!session.getState().loaded) void session.ready.then(() => this.trim());
    this.parked = [...this.parked.filter((p) => p.session !== session), { id, session }];
    this.trim();
  }

  /** Fecha as mais antigas até caber. opening: bytes do PDF que está para abrir. */
  trim(opening = 0) {
    const total = () => this.parked.reduce((n, p) => n + p.session.bytes, Math.max(opening, this.front?.bytes ?? 0));
    while (this.parked.length > this.maxParked || (this.parked.length > 0 && total() > this.maxBytes)) this.parked.shift()!.session.close();
  }

  /** Com o app em segundo plano o iPad encerra primeiro os mais pesados: os PDFs grandes saem. */
  lighten() {
    this.drop((p) => p.session.bytes > HEAVY_BYTES);
  }

  private drop(out: (p: Parked<Doc>) => boolean) {
    const gone = this.parked.filter(out);
    this.parked = this.parked.filter((p) => !gone.includes(p));
    for (const p of gone) p.session.close();
  }
}
