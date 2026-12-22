import { lazy, Suspense, useCallback, useEffect, useState } from 'react';

import { useBackStep } from './backGesture';
import { handleRedirect, hasLoggedInBefore, isConfigured, logout } from './auth/googleAuth';
import { LibraryScreen, type OpenContext, type PdfEntry, type Place } from './library/LibraryScreen';
import { createServices, type Services } from './services';
import { noteWhere, takeWhere } from './sync/resume';
import { LogoutSheet } from './ui/LogoutSheet';
import { LoginScreen, SetupScreen } from './ui/Welcome';
import { useIdleChores } from './useIdleChores';

// O leitor (pdf.js e pdf-lib) só carrega quando um PDF é aberto: a biblioteca abre mais rápido.
const ReaderScreen = lazy(() => import('./viewer/ReaderScreen').then((m) => ({ default: m.ReaderScreen })));
const SettingsSheet = lazy(() => import('./settings/SettingsSheet').then((m) => ({ default: m.SettingsSheet })));
const demo = new URLSearchParams(location.search).has('demo');

type OpenTab = { entry: PdfEntry; ctx: OpenContext };

const loginMessage = handleRedirect();
/** Se o app acabou de ir ao Google (ou trocar de versão), volta para onde estava. */
const resumed = takeWhere<{ place: Place; current: OpenTab | null }>();

/** Só pede para entrar quem nunca entrou: com a sessão vencida o app continua inteiro. */
const entered = demo || hasLoggedInBefore();

let starting: Promise<Services> | null = null;
/** Monta os serviços uma vez só e já começa a sincronizar. */
function startServices(): Promise<Services> {
  starting ??= (async () => {
    const services = demo ? await (await import('./demo')).createDemoServices() : await createServices();
    // Pede ao Safari para não apagar os PDFs e rascunhos quando faltar espaço.
    void navigator.storage?.persist?.().catch(() => false);
    void services.sync.start();
    return services;
  })();
  return starting;
}

export default function App() {
  const [services, setServices] = useState<Services | null>(null);
  const [failed, setFailed] = useState<Error | null>(null);
  const [place, setPlace] = useState<Place>(resumed?.place ?? { view: 'home' });
  const [current, setCurrent] = useState<OpenTab | null>(resumed?.current ?? null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [notice, setNotice] = useState<string | null>(entered ? loginMessage : null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (entered) startServices().then(setServices, setFailed);
  }, []);

  useEffect(
    () =>
      services?.saver.watch({
        done: (_id, res) => {
          if (res.kind === 'saved') setRefreshKey((n) => n + 1);
          if (res.kind !== 'conflict') return;
          setNotice(`O PDF tinha mudado de um jeito que não deu para juntar. Para não perder nada, suas anotações foram salvas em “${res.file.name}”.`);
        },
      }),
    [services],
  );

  // Uma tela de entrada antiga, guardada pelo Safari, não vale depois de já ter entrado.
  useEffect(() => {
    const fresh = (e: PageTransitionEvent) => e.persisted && !demo && hasLoggedInBefore() !== entered && location.reload();
    window.addEventListener('pageshow', fresh);
    return () => window.removeEventListener('pageshow', fresh);
  }, []);
  useBackStep(() => setPlace((p) => (p.view === 'folder' && p.trail.length > 1 ? { view: 'folder', trail: p.trail.slice(0, -1) } : { view: 'home' })), !current);

  useEffect(() => noteWhere({ place, current }), [place, current]);
  useIdleChores(services, !current && !settingsOpen, entered && !demo);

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

  const back = useCallback((lastSave: Promise<unknown>) => {
    void lastSave.finally(() => setRefreshKey((n) => n + 1));
    setCurrent(null);
  }, []);

  // Sem o armazenamento do aparelho nada funciona: a tela de erro oferece recarregar.
  if (failed) throw failed;
  if (!isConfigured() && !demo) return <SetupScreen />;
  if (!entered) return <LoginScreen message={loginMessage} />;
  const spinner = (
    <div className="center-message full">
      <div className="spinner" />
    </div>
  );
  if (!services) return spinner;

  const leave = () => setLeaving(true);
  const settingsSheet = settingsOpen && (
    <Suspense fallback={null}>
      <SettingsSheet
        offline={services.offline}
        onClose={() => setSettingsOpen(false)}
        onLogout={leave}
      />
    </Suspense>
  );

  const logoutSheet = leaving && (
    <LogoutSheet
      sync={services.sync}
      onClose={() => setLeaving(false)}
      onConfirm={() => {
        if (!demo) logout();
        location.reload();
      }}
    />
  );

  if (current) {
    return (
      <Suspense fallback={spinner}>
        <ReaderScreen
          key={current.entry.id}
          entry={current.entry}
          services={services}
          onBack={back}
          onSettings={() => setSettingsOpen(true)}
        />
        {settingsSheet}
        {logoutSheet}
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
        onSettings={() => setSettingsOpen(true)}
        onLogout={leave}
        refreshKey={refreshKey}
        notice={notice}
        onDismissNotice={() => setNotice(null)}
      />
      {settingsSheet}
      {logoutSheet}
    </>
  );
}
