/**
 * Modo demonstração (endereço com ?demo): um "Drive" de mentira, guardado só na memória,
 * com um PDF de exemplo. Serve para testar o leitor e a caneta sem conta Google.
 *
 * ?demo&offline começa sem rede; no console, acantoDrive.offline = true/false alterna e
 * acantoDrive.failWith.set('*', { status: 401 }) simula a sessão do Google vencida.
 * ?demo&pastas=30 mostra a biblioteca com esse número de pastas (0 = a primeira vez).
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
  const roots = [{ id: 'demo', name: 'Exemplo' }];
  const wanted = Number(new URLSearchParams(location.search).get('pastas') ?? 1);
  const names = ['Dermatologia', 'Farmacologia', 'Semiologia', 'Anatomia do tórax', 'Saúde da família e comunidade: aulas, protocolos do município e casos clínicos do segundo semestre'];
  for (let i = 1; i < wanted; i++) {
    const root = { id: `demo-${i}`, name: names[(i - 1) % names.length] + (i > names.length ? ` ${i}` : '') };
    drive.addFolder(root.id, root.name);
    drive.addFolder(`${root.id}-sub`, 'Provas antigas', root.id);
    drive.addPdf(`${root.id}-pdf`, `${root.name} - resumo.pdf`, root.id, await samplePdf());
    roots.push(root);
  }
  // ?subpastas=N: a primeira pasta com várias subpastas, como a de um semestre.
  const subs = ['Aula 01', 'Dermatologia', 'Endocrinologia', 'Farmacologia Clínica', 'Radiologia', 'Reumatologia', 'Ortopedia e Traumatologia', 'Gestão em Saúde'];
  for (let i = 0; i < Number(new URLSearchParams(location.search).get('subpastas') ?? 0); i++) {
    const id = `demo-s${i}`;
    drive.addFolder(id, subs[i % subs.length] + (i >= subs.length ? ` ${i + 1}` : ''), 'demo');
    drive.addPdf(`${id}-pdf`, `Resumo ${i + 1}.pdf`, id, await samplePdf());
  }
  await store.setRoots(roots.slice(0, wanted));
  Object.assign(window, { acantoDrive: drive });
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
