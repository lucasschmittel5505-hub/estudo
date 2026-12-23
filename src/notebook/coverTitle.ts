/** O título da capa, medido e desenhado com a letra do Acanto (só no navegador). */
import { baseline, LABEL, LABEL_INK, LABEL_PAPER, layoutTitle, TITLE_FONT, type TitleLayout } from './cover';

let ruler: CanvasRenderingContext2D | null = null;

export function titleLayout(title: string): TitleLayout {
  ruler ??= document.createElement('canvas').getContext('2d');
  return layoutTitle(title, (text, size) => {
    if (!ruler) return text.length * size * 0.5;
    ruler.font = `${size * 10}px ${TITLE_FONT}`;
    return ruler.measureText(text).width / 10;
  });
}

/**
 * A etiqueta escrita, para o PDF: como imagem, porque levar a letra inteira junto pediria
 * outra biblioteca. null: não deu para desenhar, e a etiqueta sai em branco.
 */
export async function titleImage(title: string): Promise<Uint8Array | null> {
  const scale = 14;
  const canvas = document.createElement('canvas');
  try {
    await document.fonts.load(`20px ${TITLE_FONT}`, title);
    canvas.width = LABEL.w * scale;
    canvas.height = LABEL.h * scale;
    const c = canvas.getContext('2d')!;
    c.fillStyle = LABEL_PAPER;
    c.fillRect(0, 0, canvas.width, canvas.height);
    c.scale(scale, scale);
    c.translate(-LABEL.x, -LABEL.y);
    const layout = titleLayout(title);
    c.font = `${layout.size}px ${TITLE_FONT}`;
    c.textAlign = 'center';
    c.fillStyle = LABEL_INK;
    layout.lines.forEach((line, i) => c.fillText(line, LABEL.x + LABEL.w / 2, baseline(layout, i)));
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'));
    return blob && new Uint8Array(await blob.arrayBuffer());
  } catch {
    return null;
  } finally {
    canvas.width = canvas.height = 0;
  }
}
