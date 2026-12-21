import { lazy, Suspense, useCallback, useEffect, useState } from 'react';

import { getAccessToken, handleRedirect, hasLoggedInBefore, isConfigured, logout, startLogin } from './auth/googleAuth';
import { LibraryScreen, type OpenContext, type PdfEntry, type Place } from './library/LibraryScreen';
import { createServices, type Services } from './services';
import type { FlushResult } from './sync/saveService';

// O leitor (pdf.js e pdf-lib) só carrega quando um PDF é aberto: a biblioteca abre mais rápido.
const ReaderScreen = lazy(() => import('./viewer/ReaderScreen').then((m) => ({ default: m.ReaderScreen })));
const SettingsSheet = lazy(() => import('./settings/SettingsSheet').then((m) => ({ default: m.SettingsSheet })));
const demo = new URLSearchParams(location.search).has('demo');

const loginMessage = handleRedirect();

type OpenTab = { entry: PdfEntry; ctx: OpenContext };

export default function App() {
  const [services, setServices] = useState<Services | null>(null);
  const [loggedIn, setLoggedIn] = useState(() => demo || getAccessToken() !== null);
  const [place, setPlace] = useState<Place>({ view: 'home' });
  const [current, setCurrent] = useState<OpenTab | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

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

  const open = useCallback(
    (entry: PdfEntry, ctx: OpenContext) => {
      void services?.store.touchRecent({
        id: entry.id,
        name: entry.name,
        parentId: entry.parentId,
        modifiedTime: entry.modifiedTime,
        thumbnailLink: entry.thumbnailLink,
        size: entry.size,
        rootId: ctx.rootId,
        path: ctx.path,
      });
      setCurrent({ entry, ctx });
    },
    [services],
  );

  const back = useCallback((lastSave: Promise<FlushResult | null>) => {
    void lastSave.then((res) => {
      if (res?.kind === 'conflict') {
        setNotice(`O PDF tinha mudado de um jeito que não deu para juntar. Para não perder nada, suas anotações foram salvas em “${res.file.name}”.`);
      }
      if (res?.kind === 'error' && res.error.name === 'AuthError') setLoggedIn(false);
      setRefreshKey((n) => n + 1);
    });
    setCurrent(null);
  }, []);

  if (!isConfigured() && !demo) return <SetupScreen />;
  if (!loggedIn) return <LoginScreen message={loginMessage} expired={hasLoggedInBefore()} />;
  const spinner = (
    <div className="center-message full">
      <div className="spinner" />
    </div>
  );
  if (!services) return spinner;

  const settingsSheet = settingsOpen && (
    <Suspense fallback={null}>
      <SettingsSheet
        onClose={() => setSettingsOpen(false)}
        onLogout={
          demo
            ? undefined
            : () => {
                logout();
                setSettingsOpen(false);
                setLoggedIn(false);
              }
        }
      />
    </Suspense>
  );

  if (current) {
    return (
      <Suspense fallback={spinner}>
        <ReaderScreen
          key={current.entry.id}
          entry={current.entry}
          path={current.ctx.path}
          services={services}
          onBack={back}
          onSettings={() => setSettingsOpen(true)}
        />
        {settingsSheet}
      </Suspense>
    );
  }
  return (
    <>
      <LibraryScreen
        services={services}
        place={place}
        onPlace={setPlace}
        onOpen={open}
        onNeedLogin={needLogin}
        onSettings={() => setSettingsOpen(true)}
        refreshKey={refreshKey}
        notice={notice}
        onDismissNotice={() => setNotice(null)}
      />
      {settingsSheet}
    </>
  );
}

function Brand() {
  return (
    <div className="welcome-brand">
      <img className="welcome-icon" src={`${import.meta.env.BASE_URL}icons/icon-192.png`} alt="" />
      <h1 className="display">Margem</h1>
    </div>
  );
}

function LoginScreen({ message, expired }: { message: string | null; expired: boolean }) {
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

function SetupScreen() {
  return (
    <div className="welcome">
      <Brand />
      <p className="lead">Falta ligar o app à sua conta Google.</p>
      <p className="fine-print">Siga o passo a passo de configuração do Google e publique de novo.</p>
    </div>
  );
}
