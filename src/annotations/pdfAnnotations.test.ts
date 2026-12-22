import { decodePDFRawStream, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFString } from 'pdf-lib';
import { describe, expect, it } from 'vitest';

import { makeInk, makePdf, sampleOfEveryKind } from '../test/fixtures';
import { applyChanges, extractAnnotations } from './pdfAnnotations';

const write = async (bytes: Uint8Array, list: Parameters<typeof applyChanges>[1], deletes: Parameters<typeof applyChanges>[2] = []) =>
  (await applyChanges(bytes, list, deletes)).bytes;

async function annotsOf(bytes: Uint8Array, page = 0): Promise<PDFDict[]> {
  const doc = await PDFDocument.load(bytes);
  const arr = doc.getPage(page).node.lookup(PDFName.of('Annots'));
  if (!(arr instanceof PDFArray)) return [];
  return Array.from({ length: arr.size() }, (_, i) => arr.lookup(i, PDFDict));
}

/** PDF com anotações "de outro app" (sem a marca do app): um grifo e uma nota. */
async function pdfWithForeignAnnotation(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const annot = doc.context.obj({
    Type: 'Annot',
    Subtype: 'Highlight',
    Rect: [10, 10, 50, 20],
    QuadPoints: [10, 20, 50, 20, 10, 10, 50, 10],
    C: [1, 1, 0],
  });
  annot.set(PDFName.of('NM'), PDFString.of('pdf-expert-123'));
  page.node.addAnnot(doc.context.register(annot));
  const note = doc.context.obj({ Type: 'Annot', Subtype: 'Text', Rect: [100, 100, 120, 120] });
  page.node.addAnnot(doc.context.register(note));
  return doc.save();
}

describe('gravar e ler anotações no PDF', () => {
  it('ida e volta sem perda, para todos os tipos', async () => {
    const all = sampleOfEveryKind(0);
    const out = await write(await makePdf(1), all);
    const back = await extractAnnotations(out);
    expect(back.map((b) => b.annotation)).toEqual(all);
    expect(back.every((b) => /^\d+R/.test(b.ref ?? ''))).toBe(true);
  });

  it('usa os tipos padrão do PDF, para aparecer em outros apps', async () => {
    const out = await write(await makePdf(1), sampleOfEveryKind(0));
    const types = (await annotsOf(out)).map((d) => (d.get(PDFName.of('Subtype')) as PDFName).decodeText());
    expect(types).toEqual(['Ink', 'Ink', 'Ink', 'Ink', 'Ink', 'FreeText', 'Square', 'Highlight']);
    for (const d of await annotsOf(out)) expect(d.get(PDFName.of('AP'))).toBeInstanceOf(PDFDict);
  });

  it('a fita de esconder fica oculta para os outros apps', async () => {
    const out = await write(await makePdf(1), sampleOfEveryKind(0));
    const tape = (await annotsOf(out)).find((d) => (d.get(PDFName.of('Subtype')) as PDFName).decodeText() === 'Square')!;
    expect((tape.get(PDFName.of('F')) as PDFNumber).asNumber() & 2).toBe(2);
  });

  it('o grifo vira um grifo de verdade do PDF (QuadPoints), como o do PDF Expert', async () => {
    const mark = sampleOfEveryKind(0).find((a) => a.kind === 'highlight')!;
    const out = await write(await makePdf(1), [mark]);
    const [d] = await annotsOf(out);
    const quads = d.get(PDFName.of('QuadPoints')) as PDFArray;
    expect(quads.size()).toBe(16); // 2 linhas x 8 números
  });

  it('aplica só as mudanças e não mexe no que não mudou nem nas notas de outros apps', async () => {
    const base = await pdfWithForeignAnnotation();
    const a = makeInk(0);
    const b = makeInk(0);
    const first = await write(base, [a, b]);
    const moved = { ...b, color: '#ff0000' };
    const second = await write(first, [moved], [{ id: a.id }]);

    const back = await extractAnnotations(second);
    expect(back.filter((x) => !x.annotation.foreign).map((x) => x.annotation)).toEqual([moved]);
    expect(await annotsOf(second)).toHaveLength(3);
  });

  it('lê grifos de outros programas e deixa apagá-los, sem tocar nas notas', async () => {
    const base = await pdfWithForeignAnnotation();
    const found = await extractAnnotations(base);
    expect(found).toHaveLength(1);
    const mark = found[0].annotation;
    expect(mark).toMatchObject({ kind: 'highlight', color: '#ffff00', rects: [[10, 10, 50, 20]] });

    const out = await write(base, [], [{ id: mark.id, sig: mark.foreign }]);
    const left = (await annotsOf(out)).map((d) => (d.get(PDFName.of('Subtype')) as PDFName).decodeText());
    expect(left).toEqual(['Text']);
  });

  it('não apaga a anotação errada se outro programa renumerou o arquivo', async () => {
    const base = await pdfWithForeignAnnotation();
    const [found] = await extractAnnotations(base);
    const out = await write(base, [], [{ id: found.annotation.id, sig: 'Highlight:999,999,999,999' }]);
    expect(await annotsOf(out)).toHaveLength(2);
  });

  it('aplicar as mesmas mudanças duas vezes não duplica nada', async () => {
    const a = makeInk(0);
    const once = await write(await makePdf(1), [a]);
    const twice = await write(once, [a, makeInk(0)]);
    expect((await extractAnnotations(twice)).map((b) => b.annotation.id)).toHaveLength(2);
  });

  it('o traço da caneta vai para o PDF como linhas curvas, sem contorno preenchido', async () => {
    const out = await write(await makePdf(1), [makeInk(0)]);
    const [d] = await annotsOf(out);
    const ap = (d.lookup(PDFName.of('AP')) as PDFDict).lookup(PDFName.of('N')) as PDFRawStream;
    const content = new TextDecoder().decode(decodePDFRawStream(ap).decode());
    expect(content).toMatch(/ c\b/);
    expect(content).toMatch(/\bS\b/);
    expect(content).not.toMatch(/\bf\b/);
  });

  it('regravar várias vezes não faz o arquivo crescer sem parar', async () => {
    let bytes = await makePdf(1);
    const set = sampleOfEveryKind(0);
    bytes = await write(bytes, set);
    const size1 = bytes.length;
    for (let i = 0; i < 4; i++) bytes = await write(bytes, set);
    expect(bytes.length).toBeLessThan(size1 * 1.3);
  });

  it('um traço comum ocupa pouco no arquivo (antes eram uns 13 KB)', async () => {
    const wave = (k: number) =>
      makeInk(0, { points: Array.from({ length: 80 }, (_, i) => ({ x: 100 + i * 1.234567, y: 700 - k + Math.sin(i / 5) * 7.654321, pressure: 0.5 + Math.sin(i) / 9 })) });
    const strokes = Array.from({ length: 20 }, (_, k) => wave(k));
    const empty = await makePdf(1);
    const out = await write(empty, strokes);
    expect((out.length - empty.length) / strokes.length).toBeLessThan(4000);
    const back = (await extractAnnotations(out)).map((e) => e.annotation);
    expect(back[0]).toMatchObject({ id: strokes[0].id, kind: 'ink' });
    const p = (back[0] as typeof strokes[0]).points[40];
    expect(p.x).toBeCloseTo(strokes[0].points[40].x, 2);
  });

  it('continua lendo os dados no formato anterior (texto codificado, sem arredondar)', async () => {
    const a = makeInk(0, { width: 1.23456 });
    const doc = await PDFDocument.load(await write(await makePdf(1), [a]));
    const annot = (doc.getPage(0).node.lookup(PDFName.of('Annots')) as PDFArray).lookup(0, PDFDict);
    annot.set(PDFName.of('EstudoData'), PDFHexString.fromText(JSON.stringify(a)));
    expect((await extractAnnotations(await doc.save()))[0].annotation).toEqual(a);
  });

  it('regravar um grifo de outro programa substitui o original em vez de dobrar', async () => {
    const [foreign] = (await extractAnnotations(await pdfWithForeignAnnotation())).map((e) => e.annotation);
    const out = await write(await pdfWithForeignAnnotation(), [foreign]);
    expect((await extractAnnotations(out)).filter((e) => e.annotation.kind === 'highlight')).toHaveLength(1);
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

  it('reconhece e apaga anotações gravadas quando o app tinha outro nome', async () => {
    const all = sampleOfEveryKind(0);
    const doc = await PDFDocument.load(await write(await makePdf(1), all));
    const list = doc.getPage(0).node.lookup(PDFName.of('Annots'), PDFArray);
    for (let i = 0; i < list.size(); i++) list.lookup(i, PDFDict).set(PDFName.of('T'), PDFString.of('Margem'));
    const old = await doc.save();
    const back = await extractAnnotations(old);
    expect(back.map((b) => b.annotation)).toEqual(all);
    expect(await annotsOf(await write(old, [], all.map((a) => ({ id: a.id }))))).toHaveLength(0);
  });

  it('texto com caracteres fora da fonte padrão não quebra a gravação', async () => {
    const out = await write(await makePdf(1), [
      { id: 'g', page: 0, kind: 'text', x: 10, y: 100, width: 100, fontSize: 12, color: '#000000', lines: ['β-bloqueador 😀'], createdAt: 1 },
    ]);
    expect((await extractAnnotations(out))[0].annotation).toMatchObject({ lines: ['β-bloqueador 😀'] });
  });
});
