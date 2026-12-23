/**
 * O pdf.js lê as fotos JPEG com o `ImageDecoder` do navegador. O Safari não tem um, e aí
 * ele as decodifica em JavaScript: em PDF escaneado, é quase toda a espera da página.
 * `createImageBitmap` faz o mesmo serviço, nativo, e o Safari tem.
 *
 * Só cobre o que o pdf.js usa. Se falhar, ele volta sozinho para a decodificação dele.
 */
type Init = { data: Uint8Array<ArrayBuffer>; type: string; desiredWidth?: number; desiredHeight?: number };

export class NativeJpeg {
  static async isTypeSupported(type: string) {
    return type === 'image/jpeg';
  }

  private init: Init;
  constructor(init: Init) {
    this.init = init;
  }

  async decode() {
    const { data, type, desiredWidth, desiredHeight } = this.init;
    const small = desiredWidth && desiredHeight ? { resizeWidth: desiredWidth, resizeHeight: desiredHeight } : undefined;
    const image = await createImageBitmap(new Blob([data], { type }), small);
    // O pdf.js pergunta o tamanho por estes nomes.
    return { image: Object.assign(image, { displayWidth: image.width, displayHeight: image.height }) };
  }

  close() {}
}

const scope = globalThis as { ImageDecoder?: unknown };
if (typeof scope.ImageDecoder === 'undefined' && typeof createImageBitmap === 'function') scope.ImageDecoder = NativeJpeg;
