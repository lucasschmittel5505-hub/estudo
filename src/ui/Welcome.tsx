/** Telas de entrada: login com o Google e configuração que falta. */
import { startLogin } from '../auth/googleAuth';

function Brand() {
  return (
    <div className="welcome-brand">
      <img className="welcome-icon" src={`${import.meta.env.BASE_URL}icons/icon-192.png`} alt="" />
      <h1 className="display">Margem</h1>
    </div>
  );
}

export function LoginScreen({ message, expired }: { message: string | null; expired: boolean }) {
  return (
    <div className="welcome">
      <Brand />
      <p className="lead">
        {expired
          ? 'Sua sessão do Google expirou. Entre de novo para continuar; nenhuma anotação se perdeu.'
          : 'Leia e anote as suas apostilas em PDF direto do Google Drive.'}
      </p>
      {message && <p className="error-text">{message}</p>}
      <button className="primary-button big" onClick={startLogin}>
        Entrar com o Google
      </button>
      <p className="fine-print">O app só mostra e só altera as pastas que você escolher, e nunca apaga arquivos do seu Drive.</p>
    </div>
  );
}

export function SetupScreen() {
  return (
    <div className="welcome">
      <Brand />
      <p className="lead">Falta ligar o app à sua conta Google.</p>
      <p className="fine-print">Siga o passo a passo de configuração do Google e publique de novo.</p>
    </div>
  );
}
