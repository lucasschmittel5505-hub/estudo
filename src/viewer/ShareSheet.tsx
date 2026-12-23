/** Compartilhar uma cópia do PDF, com as anotações, pela janela do próprio iPad. */
import { useState } from 'react';

import { bare } from '../library/model';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { pageInWorker } from '../workers/pdfWorkerClient';

type What = 'all' | 'page';
type Props = { name: string; page: number; pageCount: number; copy: () => Promise<Uint8Array>; onClose: () => void };

/** Abre a janela do iPad. Onde ela não existe (computador), baixa o arquivo. false = o toque já "venceu". */
async function hand(file: File): Promise<boolean> {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError') return false;
      if (name !== 'AbortError') throw err;
    }
    return true;
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

export function ShareSheet({ name, page, pageCount, copy, onClose }: Props) {
  const [busy, setBusy] = useState<What | null>(null);
  /** Pronto, à espera de um toque novo: o iPad só abre a janela logo depois de um toque. */
  const [ready, setReady] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  const give = async (file: File) => {
    if (await hand(file)) onClose();
    else setReady(file);
  };

  const run = async (what: What, make: () => Promise<File>) => {
    setBusy(what);
    setError(null);
    try {
      await give(await make());
    } catch (err) {
      console.error('Falha ao compartilhar', err);
      setError(navigator.onLine ? 'Não deu para preparar a cópia deste PDF. Tente de novo.' : 'Este PDF não está inteiro no aparelho. Conecte à internet e tente de novo.');
    }
    setBusy(null);
  };

  const make = async (what: What) => {
    const all = await copy();
    // O worker fica com os bytes que recebe: vai uma cópia, os originais podem estar em uso.
    const bytes = what === 'all' ? all : await pageInWorker(all.slice(), page);
    const title = what === 'all' ? bare(name) : `${bare(name)} - página ${page + 1}`;
    return new File([bytes as BlobPart], `${title}.pdf`, { type: 'application/pdf' });
  };

  const option = (what: What, icon: string, label: string, detail: string) => (
    <button className="share-option" disabled={!!busy} onClick={() => void run(what, () => make(what))}>
      <Icon name={icon} size={24} />
      <span>
        <strong>{label}</strong>
        <span className="muted">{busy === what ? 'Preparando…' : detail}</span>
      </span>
    </button>
  );

  return (
    <Sheet
      title="Compartilhar"
      onClose={onClose}
      right={
        <button className="text-button" onClick={onClose}>
          Fechar
        </button>
      }
    >
      {ready ? (
        <div className="share-ready">
          <p>A cópia está pronta.</p>
          <button className="button primary" onClick={() => void run('all', async () => ready)}>
            Escolher para onde enviar
          </button>
        </div>
      ) : (
        <>
          {option('all', 'book', 'PDF inteiro', pageCount === 1 ? '1 página' : `${pageCount} páginas`)}
          {pageCount > 1 && option('page', 'page', 'Só esta página', `Página ${page + 1}`)}
        </>
      )}
      <p className={error ? 'error-text' : 'muted'} role={error ? 'alert' : undefined}>
        {error ?? 'Vai uma cópia com as suas anotações. O PDF do Drive continua como está.'}
      </p>
    </Sheet>
  );
}
