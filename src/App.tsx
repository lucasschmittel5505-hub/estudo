import { lazy, Suspense, useCallback, useEffect, useState } from 'react';

import { getAccessToken, handleRedirect, hasLoggedInBefore, isConfigured, startLogin } from './auth/googleAuth';
import { LibraryScreen, type Crumb } from './library/LibraryScreen';
import type { LibraryEntry } from './repo/libraryRepository';
import { createServices, type Services } from './services';
import type { FlushResult } from './sync/saveService';

type PdfEntry = Extract<LibraryEntry, { kind: 'pdf' }>;

// O leitor (pdf.js e pdf-lib) só carrega quando um PDF é aberto: a biblioteca abre mais rápido.
const ReaderScreen = lazy(() => import('./viewer/ReaderScreen').then((m) => ({ default: m.ReaderScreen })));
const demo = new URLSearchParams(location.search).has('demo');

const loginMessage = handleRedirect();

export default function App() {
  const [services, setServices] = useState<Services | null>(null);
  const [loggedIn, setLoggedIn] = useState(() => demo || getAccessToken() !== null);
  const [trail, setTrail] = useState<Crumb[]>([]);
  const [reading, setReading] = useState<PdfEntry | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const create = demo ? import('./demo').then((m) => m.createDemoServices()) : createServices();
    void create.then(async (s) => {
      setServices(s);
      // Envia o que ficou pendente de sessões anteriores (por exemplo, se o app foi fechado no meio).
      if (!demo && getAccessToken() && (await s.store.listPending()).length > 0) {
        await s.saver.flushAll();
        setRefreshKey((n) => n + 1);
      }
    });
  }, []);

  const needLogin = useCallback(() => setLoggedIn(false), []);

  const closeReader = useCallback((lastSave: Promise<FlushResult | null>) => {
    setReading(null);
    void lastSave.then((res) => {
      if (res?.kind === 'conflict') {
        setNotice(`O PDF tinha mudado no Drive. Para não perder nada, suas anotações foram salvas em “${res.file.name}”.`);
      }
      if (res?.kind === 'error' && res.error.name === 'AuthError') setLoggedIn(false);
      setRefreshKey((n) => n + 1);
    });
  }, []);

  if (!isConfigured() && !demo) return <SetupScreen />;
  if (!loggedIn) return <LoginScreen message={loginMessage} expired={hasLoggedInBefore()} />;
  const spinner = (
    <div className="center-message full">
      <div className="spinner" />
    </div>
  );
  if (!services) return spinner;
  if (reading) {
    return (
      <Suspense fallback={spinner}>
        <ReaderScreen key={reading.id} entry={reading} services={services} onClose={closeReader} />
      </Suspense>
    );
  }
  return (
    <LibraryScreen
      services={services}
      trail={trail}
      onTrail={setTrail}
      onOpen={setReading}
      onNeedLogin={needLogin}
      refreshKey={refreshKey}
      notice={notice}
      onDismissNotice={() => setNotice(null)}
    />
  );
}

function LoginScreen({ message, expired }: { message: string | null; expired: boolean }) {
  return (
    <div className="welcome">
      <img className="welcome-icon" src={`${import.meta.env.BASE_URL}icons/icon-192.png`} alt="" />
      <h1>Estudo</h1>
      <p className="muted">
        {expired
          ? 'Sua sessão do Google expirou. Entre de novo para continuar; nenhuma anotação se perdeu.'
          : 'Leia e anote os seus PDFs de estudo direto do Google Drive.'}
      </p>
      {message && <p className="error-text">{message}</p>}
      <button className="primary-button" onClick={startLogin}>
        Entrar com o Google
      </button>
      <p className="fine-print">
        O app só mostra e só altera as pastas que você escolher, e nunca apaga arquivos do seu Drive.
      </p>
    </div>
  );
}

function SetupScreen() {
  return (
    <div className="welcome">
      <img className="welcome-icon" src={`${import.meta.env.BASE_URL}icons/icon-192.png`} alt="" />
      <h1>Estudo</h1>
      <p className="muted">Falta ligar o app à sua conta Google.</p>
      <p className="fine-print">Siga o passo a passo de configuração do Google e publique de novo.</p>
    </div>
  );
}
