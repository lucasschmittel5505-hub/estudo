/**
 * Modo demonstração (endereço com ?demo): um "Drive" de mentira, guardado só na memória,
 * com um PDF de exemplo. Serve para testar o leitor e a caneta sem conta Google.
 *
 * ?demo&offline começa sem rede; no console, margemDrive.offline = true/false alterna e
 * margemDrive.failWith.set('*', { status: 401 }) simula a sessão do Google vencida.
 */
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';

import { buildServices, type Services } from './services';
import { LocalStore } from './storage/localStore';
import { FakeDrive } from './test/fakeDrive';

async function samplePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const lorem =
    'A insuficiencia cardiaca e uma sindrome clinica em que o coracao nao consegue bombear sangue suficiente para atender as necessidades do organismo.';
  for (let i = 1; i <= 12; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Capitulo ${i}`, { x: 56, y: 770, size: 26, font: bold, color: rgb(0.1, 0.2, 0.5) });
    for (let l = 0; l < 26; l++) {
      page.drawText(lorem.slice(0, 70 + ((l * 7) % 30)), { x: 56, y: 720 - l * 24, size: 11, font });
    }
    page.drawText(`${i}`, { x: 290, y: 30, size: 10, font });
  }
  return doc.save();
}

export async function createDemoServices(): Promise<Services> {
  const drive = new FakeDrive();
  drive.addFolder('demo', 'Exemplo');
  drive.addPdf('demo-pdf', 'Cardiologia - exemplo.pdf', 'demo', await samplePdf());
  drive.addPdf('demo-pdf-2', 'Pneumologia - exemplo.pdf', 'demo', await samplePdf());
  // Só no computador de desenvolvimento: um PDF real posto em public/__tmp (fora do git).
  if (import.meta.env.DEV) {
    const res = await fetch(`${import.meta.env.BASE_URL}__tmp/h.pdf`).catch(() => null);
    if (res?.ok && res.headers.get('content-type')?.includes('pdf')) {
      drive.addPdf('demo-real', 'Apostila real (teste).pdf', 'demo', new Uint8Array(await res.arrayBuffer()));
    }
  }
  const store = await LocalStore.open('estudo-demo');
  await store.setRoots([{ id: 'demo', name: 'Exemplo' }]);
  Object.assign(window, { margemDrive: drive });
  drive.offline = new URLSearchParams(location.search).has('offline');
  return buildServices(drive, store, {
    isConnected: () => !drive.failWith.has('*'),
    isOnline: () => !drive.offline,
    login: async () => {
      drive.failWith.delete('*');
      return null;
    },
  });
}
