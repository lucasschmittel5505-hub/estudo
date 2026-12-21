/**
 * Cores das capas das pastas (iguais às do desenho: lavanda, sálvia, pêssego, azul...).
 * Ficam só no app; nada muda no Drive.
 */
export type CoverColor = { id: string; name: string; bg: string; line: string; ink: string };

export const COVER_COLORS: CoverColor[] = [
  { id: 'lavanda', name: 'Lavanda', bg: '#e4dcf6', line: '#b6a3e6', ink: '#3b2a66' },
  { id: 'salvia', name: 'Sálvia', bg: '#dbe6d6', line: '#9fb897', ink: '#2f4a33' },
  { id: 'pessego', name: 'Pêssego', bg: '#f3dccd', line: '#d8a88d', ink: '#5e3523' },
  { id: 'azul', name: 'Azul', bg: '#dfe4f3', line: '#a3b0da', ink: '#27345e' },
  { id: 'mostarda', name: 'Mostarda', bg: '#f2e8c4', line: '#d3bd6c', ink: '#574617' },
  { id: 'rosa', name: 'Rosa', bg: '#f3dbe3', line: '#d9a1b4', ink: '#5e2638' },
];

/** Desenhos de capa (anéis, quadriculado, folhas, listras), um por pasta. */
export const COVER_PATTERNS = ['rings', 'grid', 'stack', 'lines'] as const;

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

export function coverFor(folderId: string | undefined, chosen?: string): CoverColor {
  const byChoice = COVER_COLORS.find((c) => c.id === chosen);
  if (byChoice) return byChoice;
  return COVER_COLORS[folderId ? hash(folderId) % COVER_COLORS.length : 0];
}

export function patternFor(folderId: string) {
  return COVER_PATTERNS[hash(folderId + '*') % COVER_PATTERNS.length];
}

export const coverStyle = (c: CoverColor) =>
  ({ '--cover-bg': c.bg, '--cover-line': c.line, '--cover-ink': c.ink }) as React.CSSProperties;
