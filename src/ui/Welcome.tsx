/** Telas de entrada: login com o Google e configuração que falta. */
import type { ReactNode } from 'react';

import { startLogin } from '../auth/googleAuth';
import { TopStrip } from './Sheet';

/** Página de rosto: a folhagem na margem, o texto limpo ao lado. */
function TitlePage({ children }: { children: ReactNode }) {
  return (
    <div className="welcome">
      <TopStrip />
      <div className="willow" aria-hidden="true" />
      <main className="welcome-text">
        <h1>Margem</h1>
        {children}
      </main>
    </div>
  );
}

export function LoginScreen({ message, expired }: { message: string | null; expired: boolean }) {
  return (
    <TitlePage>
      <p className="lead">
        {expired
          ? 'Entre de novo no Google para continuar. Nenhuma anotação se perdeu.'
          : 'Leia, grife e escreva nos PDFs do seu Google Drive, com ou sem internet.'}
      </p>
      {message && <p className="error-text">{message}</p>}
      <button className="button primary big" onClick={() => void startLogin()}>
        Entrar com o Google
      </button>
      <p className="muted">O app só mostra e só altera as pastas que você escolher, e nunca apaga arquivos do seu Drive.</p>
    </TitlePage>
  );
}

export function SetupScreen() {
  return (
    <TitlePage>
      <p className="lead">Falta ligar o app à sua conta Google.</p>
      <p className="muted">Siga o passo a passo de configuração do Google e publique de novo.</p>
    </TitlePage>
  );
}
