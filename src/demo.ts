/**
 * Modo demonstração (endereço com ?demo): um "Drive" de mentira, guardado só na memória,
 * com um PDF de exemplo. Serve para testar o leitor e a caneta sem conta Google.
 */
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';

import { LibraryRepository } from './repo/libraryRepository';
import type { Services } from './services';
import { LocalStore } from './storage/localStore';
import { SaveService } from './sync/saveService';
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
  const store = await LocalStore.open('estudo-demo');
  await store.setRoots([{ id: 'demo', name: 'Exemplo' }]);
  const repo = new LibraryRepository(drive, store);
  return { store, repo, saver: new SaveService(drive, store, repo.guard) };
}
