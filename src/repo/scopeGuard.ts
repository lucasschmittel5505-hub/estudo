/**
 * Trava de segurança: o app só lê e grava arquivos que estão dentro das pastas
 * escolhidas pelo usuário (em qualquer nível abaixo delas).
 */
import type { DriveClient } from '../drive/driveClient';

const MAX_DEPTH = 40;

export const OUT_OF_SCOPE = 'Este arquivo está fora das pastas escolhidas no app.';

export class OutOfScopeError extends Error {
  constructor() {
    super(OUT_OF_SCOPE);
    this.name = 'OutOfScopeError';
  }
}

/** Parentesco guardado no aparelho, para abrir PDFs sem internet. */
export type ParentStore = {
  getParents(id: string): Promise<string[] | undefined>;
  putParents(id: string, parents: string[]): Promise<void>;
};

export class ScopeGuard {
  /** Só o que o Drive respondeu nesta sessão: é o que vale para gravar. */
  private parentCache = new Map<string, string[]>();

  constructor(
    private drive: Pick<DriveClient, 'getFile'>,
    private rootIds: () => Promise<string[]>,
    private saved?: ParentStore,
  ) {}

  /** Anota pais já conhecidos (vindos do Drive), para evitar novas consultas. */
  remember(fileId: string, parents: string[] | undefined, persist = true) {
    if (!parents) return;
    this.parentCache.set(fileId, parents);
    if (persist) void this.saved?.putParents(fileId, parents).catch(() => undefined);
  }

  private async driveParents(id: string): Promise<string[]> {
    const known = this.parentCache.get(id);
    if (known) return known;
    const parents = (await this.drive.getFile(id)).parents ?? [];
    this.remember(id, parents);
    return parents;
  }

  /** Sobe pelas pastas até achar uma de "roots". null = falta saber de quem algum item é filho. */
  private async climb(fileId: string, parentsOf: (id: string) => Promise<string[] | undefined>, rootIds: string[]): Promise<boolean | null> {
    const roots = new Set(rootIds);
    if (roots.size === 0) return false;
    let frontier = [fileId];
    let unknown = false;
    const seen = new Set<string>();
    for (let depth = 0; depth < MAX_DEPTH && frontier.length > 0; depth++) {
      const next: string[] = [];
      for (const id of frontier) {
        if (seen.has(id)) continue;
        seen.add(id);
        const parents = await parentsOf(id);
        if (!parents) unknown = true;
        for (const p of parents ?? []) {
          if (roots.has(p)) return true;
          next.push(p);
        }
      }
      frontier = next;
    }
    return unknown ? null : false;
  }

  /** Confere no Drive. Obrigatório antes de gravar. */
  async isInside(fileId: string): Promise<boolean> {
    return (await this.climb(fileId, (id) => this.driveParents(id), await this.rootIds())) === true;
  }

  async assertInside(fileId: string): Promise<void> {
    if (!(await this.isInside(fileId))) throw new OutOfScopeError();
  }

  /** Confere só com o que está guardado no aparelho (para abrir sem internet). null = não sei. */
  async isInsideLocally(fileId: string, roots?: string[]): Promise<boolean | null> {
    return this.climb(fileId, async (id) => this.parentCache.get(id) ?? (await this.saved?.getParents(id)), roots ?? (await this.rootIds()));
  }
}
