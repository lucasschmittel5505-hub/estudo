import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFString } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { makeInk, makePdf, sampleOfEveryKind } from '../test/fixtures';
import { extractAnnotations, writeAnnotations } from './pdfAnnotations';

async function annotsOf(bytes: Uint8Array, page = 0): Promise<PDFDict[]> {
  const doc = await PDFDocument.load(bytes);
  const arr = doc.getPage(page).node.lookup(PDFName.of('Annots'));
  if (!(arr instanceof PDFArray)) return [];
  return Array.from({ length: arr.size() }, (_, i) => arr.lookup(i, PDFDict));
}

/** PDF com uma anotação "de outro app" (sem a marca do Estudo). */
async function pdfWithForeignAnnotation(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const annot = doc.context.obj({ Type: 'Annot', Subtype: 'Highlight', Rect: [10, 10, 50, 20] });
  annot.set(PDFName.of('NM'), PDFString.of('pdf-expert-123'));
  page.node.addAnnot(doc.context.register(annot));
  return doc.save();
}

describe('gravar e ler anotações no PDF', () => {
  it('ida e volta sem perda, para todos os tipos', async () => {
    const all = sampleOfEveryKind(0);
    const out = await writeAnnotations(await makePdf(1), all, 'replace');
    const back = await extractAnnotations(out);
    expect(back.map((b) => b.annotation)).toEqual(all);
    expect(back.every((b) => /^\d+R/.test(b.ref ?? ''))).toBe(true);
  });

  it('usa os tipos padrão do PDF, para aparecer em outros apps', async () => {
    const out = await writeAnnotations(await makePdf(1), sampleOfEveryKind(0), 'replace');
    const types = (await annotsOf(out)).map((d) => (d.get(PDFName.of('Subtype')) as PDFName).decodeText());
    expect(types).toEqual(['Ink', 'Ink', 'Ink', 'Ink', 'Ink', 'FreeText', 'Square']);
    for (const d of await annotsOf(out)) expect(d.get(PDFName.of('AP'))).toBeInstanceOf(PDFDict);
  });

  it('a fita de esconder fica oculta para os outros apps', async () => {
    const out = await writeAnnotations(await makePdf(1), sampleOfEveryKind(0), 'replace');
    const tape = (await annotsOf(out)).find((d) => (d.get(PDFName.of('Subtype')) as PDFName).decodeText() === 'Square')!;
    expect((tape.get(PDFName.of('F')) as PDFNumber).asNumber() & 2).toBe(2);
  });

  it('replace troca o conjunto do app e não mexe em anotações de outros apps', async () => {
    const base = await pdfWithForeignAnnotation();
    const first = await writeAnnotations(base, [makeInk(0), makeInk(0)], 'replace');
    const kept = makeInk(0);
    const second = await writeAnnotations(first, [kept], 'replace');

    const back = await extractAnnotations(second);
    expect(back.map((b) => b.annotation.id)).toEqual([kept.id]);
    expect(await annotsOf(second)).toHaveLength(2);
  });

  it('append só acrescenta e não duplica o que já está no arquivo', async () => {
    const a = makeInk(0);
    const once = await writeAnnotations(await makePdf(1), [a], 'append');
    const twice = await writeAnnotations(once, [a, makeInk(0)], 'append');
    expect((await extractAnnotations(twice)).map((b) => b.annotation.id)).toHaveLength(2);
  });

  it('regravar várias vezes não faz o arquivo crescer sem parar', async () => {
    let bytes = await makePdf(1);
    const set = sampleOfEveryKind(0);
    bytes = await writeAnnotations(bytes, set, 'replace');
    const size1 = bytes.length;
    for (let i = 0; i < 4; i++) bytes = await writeAnnotations(bytes, set, 'replace');
    expect(bytes.length).toBeLessThan(size1 * 1.3);
  });

  it('lê os traços gravados pela primeira versão do app', async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const annot = doc.context.obj({ Type: 'Annot', Subtype: 'Ink', Rect: [0, 0, 10, 10], InkList: [[1, 2, 3, 4]], C: [1, 0, 0], BS: { W: 2 } });
    annot.set(PDFName.of('NM'), PDFString.of('estudo:antigo'));
    page.node.addAnnot(doc.context.register(annot));
    const [old] = await extractAnnotations(await doc.save());
    expect(old.annotation).toMatchObject({ id: 'antigo', kind: 'ink', color: '#ff0000', width: 2 });
  });

  it('texto com caracteres fora da fonte padrão não quebra a gravação', async () => {
    const out = await writeAnnotations(
      await makePdf(1),
      [{ id: 'g', page: 0, kind: 'text', x: 10, y: 100, width: 100, fontSize: 12, color: '#000000', lines: ['β-bloqueador 😀'], createdAt: 1 }],
      'replace',
    );
    expect((await extractAnnotations(out))[0].annotation).toMatchObject({ lines: ['β-bloqueador 😀'] });
  });
});
