/** Versão do app, vinda do package.json na hora de montar (ver vite.config.ts). */
declare global {
  const __APP_VERSION__: string;
}

/** "1.0.0-beta.2" vira "Versão 1.0, em testes (2)"; "1.0.0" vira "Versão 1.0". */
export function versionLabel(version: string): string {
  const [number, stage] = version.split('-');
  const short = number.replace(/\.0$/, '');
  if (!stage) return `Versão ${short}`;
  return `Versão ${short}, em testes (${stage.split('.')[1] ?? '1'})`;
}
