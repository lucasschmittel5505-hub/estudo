/** Janelas para criar, renomear e personalizar pastas (e renomear PDFs). */
import { useState, type CSSProperties } from 'react';

import { SameNameError } from '../repo/libraryRepository';
import { FOLDER_COLOR, FOLDER_PALETTE, updateSettings, useSettings } from '../settings/settings';
import { errorKind } from '../sync/errors';
import { Icon } from '../ui/Icon';
import { Sheet } from '../ui/Sheet';
import { FolderArt } from './Folders';
import type { Crumb } from './model';
import { plantOf, plantPath, PLANTS } from './plants';

/** Por que uma mudança no Drive não aconteceu. */
export function manageMessage(err: unknown): string {
  if (err instanceof SameNameError) return err.message;
  const kind = errorKind(err);
  if (kind === 'auth') return 'Conecte ao Google e tente de novo.';
  if (kind === 'offline') return 'Sem internet. Esta mudança é feita direto no Drive.';
  if (kind === 'permanent') return 'O Google não deixou fazer esta mudança.';
  return 'O Drive não respondeu direito. Tente de novo em instantes.';
}

type NameProps = {
  title: string;
  /** Texto do botão, e enquanto ele trabalha. */
  action: string;
  working: string;
  start?: string;
  note?: string;
  onSave: (name: string) => Promise<void>;
  onClose: () => void;
};

export function NameSheet({ title, action, working, start = '', note, onSave, onClose }: NameProps) {
  const [name, setName] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = name.trim().replace(/\s+/g, ' ');

  const save = async () => {
    if (!clean || busy) return;
    if (clean === start) return onClose();
    setBusy(true);
    setError(null);
    try {
      await onSave(clean);
    } catch (err) {
      setError(manageMessage(err));
      setBusy(false);
    }
  };

  return (
    <Sheet
      title={title}
      onClose={() => !busy && onClose()}
      left={
        <button className="text-button" onClick={onClose} disabled={busy}>
          Cancelar
        </button>
      }
      right={
        <button className="text-button" type="submit" form="name-form" disabled={!clean || busy}>
          {busy ? working : action}
        </button>
      }
    >
      <form
        id="name-form"
        className="name-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <input
          className="field"
          aria-label="Nome"
          value={name}
          maxLength={150}
          autoFocus
          autoComplete="off"
          enterKeyHint="done"
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setName(e.target.value)}
        />
        <p className={error ? 'error-text' : 'muted'} role={error ? 'alert' : undefined}>
          {error ?? note}
        </p>
      </form>
    </Sheet>
  );
}

const ICONS: [string, string][] = [
  ['heart', 'Coração'], ['pulse', 'Batimento'], ['lungs', 'Pulmões'], ['brain', 'Cérebro'], ['bone', 'Osso'], ['eye', 'Olho'],
  ['stethoscope', 'Estetoscópio'], ['pill', 'Comprimido'], ['drop', 'Gota'], ['virus', 'Vírus'], ['dna', 'DNA'], ['microscope', 'Microscópio'],
  ['flask', 'Frasco'], ['baby', 'Bebê'], ['people', 'Pessoas'], ['book', 'Livro'], ['clipboard', 'Prancheta'], ['star', 'Estrela'],
];

/** Cor, planta e ícone, com a pasta em cima mudando na hora. onPaint leva a cor ao Drive ao fechar. */
export function StyleSheet({ folder, onPaint, onClose }: { folder: Crumb; onPaint: (color: string) => void; onClose: () => void }) {
  const { folderColors, folderIcons, folderPlants } = useSettings();
  const plant = plantOf(folderPlants, folder);
  const color = folderColors[folder.id] ?? FOLDER_COLOR;
  const icon = folderIcons[folder.id];
  const [before] = useState(color);
  const done = () => {
    if (color !== before) onPaint(color);
    onClose();
  };
  const setIcon = (next?: string) =>
    updateSettings(({ folderIcons: { [folder.id]: _old, ...rest } }) => ({ folderIcons: next ? { ...rest, [folder.id]: next } : rest }));

  return (
    <Sheet
      title={folder.name}
      onClose={done}
      right={
        <button className="text-button" onClick={done}>
          Pronto
        </button>
      }
    >
      <div className="style-preview">
        <FolderArt color={color} icon={icon} plant={plant} />
      </div>
      <div className="style-colors" role="group" aria-label="Cor da pasta">
        {[[FOLDER_COLOR, 'Verde do Acanto'], ...FOLDER_PALETTE].map(([c, name]) => (
          <button
            key={c}
            className={color === c ? 'swatch on' : 'swatch'}
            style={{ '--swatch': c } as CSSProperties}
            onClick={() => updateSettings((s) => ({ folderColors: { ...s.folderColors, [folder.id]: c } }))}
            aria-label={name}
            aria-pressed={color === c}
          />
        ))}
      </div>
      <div className="style-plants" role="group" aria-label="Planta da pasta">
        {PLANTS.map(({ id, name }) => (
          <button key={id} className="style-plant" onClick={() => updateSettings((s) => ({ folderPlants: { ...s.folderPlants, [folder.id]: id } }))} aria-pressed={plant === id}>
            <svg viewBox="55 26 64 60" aria-hidden="true">
              <path d={plantPath(id)} />
            </svg>
            {name}
          </button>
        ))}
      </div>
      <div className="style-icons" role="group" aria-label="Ícone da pasta">
        {ICONS.map(([id, name]) => (
          <button key={id} className="style-icon" onClick={() => setIcon(icon === id ? undefined : id)} aria-label={name} aria-pressed={icon === id}>
            <Icon name={id} size={26} />
          </button>
        ))}
      </div>
      <p className="muted style-note">A cor muda também no Google Drive. A planta e o ícone aparecem só aqui; toque de novo no ícone para tirar.</p>
    </Sheet>
  );
}
