/** O que a rodinha da sincronização mostra em cada situação. Verde só com tudo confirmado no Drive. */
import type { SyncState } from '../sync/contracts';
import type { SaveStatus } from '../sync/documentSession';

type Tone = 'ok' | 'busy' | 'wait' | 'connect' | 'error';
/** Forma e frase da rodinha. */
export type Look = { tone: Tone; text: string; count?: number };

const pdfs = (n: number) => (n === 1 ? '1 PDF' : `${n} PDFs`);

function lastTime(ms: number) {
  const d = new Date(ms);
  const today = d.toDateString() === new Date().toDateString();
  return today
    ? `às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
    : `em ${d.toLocaleDateString('pt-BR', { day: 'numeric', month: 'long' })}`;
}

export function describeSync(s: SyncState, failed: number, save?: SaveStatus, fresh = false): Look {
  const count = s.pendingCount || undefined;
  if (save?.kind === 'error' && !save.needsLogin) return { tone: 'error', text: save.message };
  if (!s.online) {
    const text = count ? `Sem internet. ${pdfs(count)} para enviar quando ela voltar.` : `Sem internet. O que você anotar fica guardado neste aparelho.`;
    return { tone: 'wait', text, count };
  }
  if (!s.connected || save?.kind === 'error') return { tone: 'connect', text: 'Conecte ao Google para sincronizar.' };
  if (s.busy || save?.kind === 'sending') return { tone: 'busy', text: 'Sincronizando' };
  // A lista de falhas chega um instante depois da contagem: sem pendência, ela já não vale.
  if (failed && s.pendingCount) return { tone: 'error', text: failed === 1 ? '1 PDF não foi enviado' : `${failed} PDFs não foram enviados` };
  if (s.problem) return { tone: 'error', text: s.problem };
  if (count || fresh || save?.kind === 'local') return { tone: 'wait', text: count ? `${pdfs(count)} para enviar` : 'Anotações novas para enviar', count };
  if (!s.lastSyncAt) return { tone: 'wait', text: 'Ainda não sincronizou' };
  if (save?.kind === 'conflict') return { tone: 'ok', text: `Tudo sincronizado. Este PDF mudou no Drive, e suas anotações foram para “${save.name}”.` };
  return { tone: 'ok', text: `Tudo sincronizado ${lastTime(s.lastSyncAt)}` };
}
