/**
 * Trava de segurança: o app só lê e grava arquivos que estão dentro das pastas
 * escolhidas pelo usuário (em qualquer nível abaixo delas).
 */
import type { DriveClient } from '../drive/driveClient';

const MAX_DEPTH = 40;

export class OutOfScopeError extends Error {
  constructor() {
    super('Este arquivo está fora das pastas escolhidas no app.');
    this.name = 'OutOfScopeError';
  }
}

export class ScopeGuard {
  private parentCache = new Map<string, string[]>();

  constructor(
    private drive: DriveClient,
    private rootIds: () => Promise<string[]>,
  ) {}

  /** Anota pais já conhecidos (vindos de uma listagem), para evitar consultas ao Drive. */
  remember(fileId: string, parents: string[] | undefined) {
    if (parents) this.parentCache.set(fileId, parents);
  }

  async isInside(fileId: string): Promise<boolean> {
    const roots = new Set(await this.rootIds());
    if (roots.size === 0) return false;
    let frontier = [fileId];
    const seen = new Set<string>();
    for (let depth = 0; depth < MAX_DEPTH && frontier.length > 0; depth++) {
      const next: string[] = [];
      for (const id of frontier) {
        if (seen.has(id)) continue;
        seen.add(id);
        let parents = this.parentCache.get(id);
        if (!parents) {
          parents = (await this.drive.getFile(id)).parents ?? [];
          this.parentCache.set(id, parents);
        }
        for (const p of parents) {
          if (roots.has(p)) return true;
          next.push(p);
        }
      }
      frontier = next;
    }
    return false;
  }

  async assertInside(fileId: string): Promise<void> {
    if (!(await this.isInside(fileId))) throw new OutOfScopeError();
  }
}
