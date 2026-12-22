/** Telas de entrada: login com o Google e configuração que falta. */
import type { ReactNode } from 'react';

import { startLogin } from '../auth/googleAuth';
import initial from './acanto.svg';

/** Página de rosto: a inicial ornamentada e o texto limpo. */
function TitlePage({ children }: { children: ReactNode }) {
  return (
    <div className="welcome">
      <main className="welcome-text">
        <img className="initial" src={initial} alt="" width={132} height={132} />
        <h1>Acanto</h1>
        {children}
      </main>
    </div>
  );
}

export function LoginScreen({ message }: { message: string | null }) {
  return (
    <TitlePage>
      <p className="lead">Leia, grife e escreva nos PDFs do seu Google Drive, com ou sem internet.</p>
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
