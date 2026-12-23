/** Criar um caderno: nome, cor da capa e papel, com a amostra mudando na hora. */
import { useEffect, useState, type CSSProperties } from 'react';

import { PAPERS, paperMarks, type Paper } from '../notebook/paper';
import { FOLDER_COLOR, FOLDER_PALETTE } from '../settings/settings';
import { Sheet } from '../ui/Sheet';
import { warmForNotebook } from '../warm';
import { draftNotebook } from './draftNotebook';
import { manageMessage } from './Dialogs';
import { NotebookCover } from './NotebookCover';

/** Um pedaço da folha no tamanho real dos riscos, para dar para comparar. */
const SAMPLE = { width: 113.4, height: 85 };

function PaperSample({ paper }: { paper: Paper }) {
  const { lines, dots } = paperMarks(paper, SAMPLE, 0.75);
  return (
    <svg className="paper-sample" viewBox={`0 0 ${SAMPLE.width} ${SAMPLE.height}`} aria-hidden="true">
      <path d={lines.map(([x0, y0, x1, y1]) => `M${x0} ${y0}L${x1} ${y1}`).join('')} />
      <path className="paper-dots" d={dots.map(([x, y]) => `M${x} ${y}h0`).join('')} />
    </svg>
  );
}

type Props = {
  /** Pasta onde ele nasce. */
  folder: string;
  onCreate: (name: string, color: string, paper: Paper) => Promise<void>;
  onClose: () => void;
};

export function NotebookSheet({ folder, onCreate, onClose }: Props) {
  const [name, setName] = useState('');
  const [color, setColor] = useState(FOLDER_COLOR);
  const [paper, setPaper] = useState<Paper>('pautado');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = name.trim().replace(/\s+/g, ' ');

  // Quem vai fazer o PDF e quem vai abri-lo já ficam prontos enquanto o nome é escrito.
  useEffect(warmForNotebook, []);
  // E o próprio PDF é feito nas pausas da escrita: ao tocar em Criar, ele já existe.
  useEffect(() => {
    if (!clean) return;
    const timer = window.setTimeout(() => void draftNotebook(clean, color, paper).catch(() => undefined), 250);
    return () => window.clearTimeout(timer);
  }, [clean, color, paper]);

  const create = async () => {
    if (!clean || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onCreate(clean, color, paper);
    } catch (err) {
      setError(manageMessage(err));
      setBusy(false);
    }
  };

  return (
    <Sheet
      title="Novo caderno"
      onClose={() => !busy && onClose()}
      left={
        <button className="text-button" onClick={onClose} disabled={busy}>
          Cancelar
        </button>
      }
      right={
        <button className="text-button" type="submit" form="name-form" disabled={!clean || busy}>
          {busy ? 'Criando…' : 'Criar'}
        </button>
      }
    >
      <form
        id="name-form"
        className="name-form"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <div className="notebook-top">
          <div className="notebook-cover">
            <NotebookCover color={color} title={clean} />
          </div>
          <div className="notebook-fields">
            <input
              className="field"
              aria-label="Nome do caderno"
              placeholder="Nome do caderno"
              value={name}
              maxLength={150}
              autoFocus
              autoComplete="off"
              enterKeyHint="done"
              onChange={(e) => setName(e.target.value)}
            />
            <div className="notebook-colors" role="group" aria-label="Cor da capa">
              {[[FOLDER_COLOR, 'Verde do Acanto'], ...FOLDER_PALETTE].map(([c, label]) => (
                <button
                  key={c}
                  type="button"
                  className={color === c ? 'swatch on' : 'swatch'}
                  style={{ '--swatch': c } as CSSProperties}
                  onClick={() => setColor(c)}
                  aria-label={label}
                  aria-pressed={color === c}
                />
              ))}
            </div>
          </div>
        </div>
        <div className="papers" role="group" aria-label="Papel">
          {PAPERS.map(([id, label]) => (
            <button key={id} type="button" className="paper" onClick={() => setPaper(id)} aria-pressed={paper === id}>
              <PaperSample paper={id} />
              {label}
            </button>
          ))}
        </div>
        <p className={error ? 'error-text' : 'muted'} role={error ? 'alert' : undefined}>
          {error ?? `É um PDF comum, criado no Google Drive em “${folder}”.`}
        </p>
      </form>
    </Sheet>
  );
}
