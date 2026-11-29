import {getDocument, GlobalWorkerOptions} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {blankLevel} from './scene';

// The isolated visual preview has no CAD server or private upload store.
export async function importLocalPdf(file: File, pageNumber: number) {
  GlobalWorkerOptions.workerSrc = workerUrl;
  const task = getDocument({data: new Uint8Array(await file.arrayBuffer()), stopAtErrors: true});
  try {
    const document = await task.promise;
    if (document.numPages > 1000 || !Number.isInteger(pageNumber) || pageNumber < 1 || pageNumber > document.numPages) {
      throw Error(`Page PDF hors limites (${document.numPages} pages).`);
    }
    const page = await document.getPage(pageNumber);
    const {width, height} = page.getViewport({scale: 1});
    const longest = Math.max(width, height);
    if (Math.min(width, height) <= 0 || longest > 100_000) throw Error('Dimensions de page invalides.');
    const viewport = page.getViewport({scale: Math.min(2, 1800 / longest)});
    const canvas = window.document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({canvas, viewport}).promise;
    let png = canvas.toDataURL('image/png');
    if (png.length > 10_000_000) {
      const smaller = window.document.createElement('canvas');
      smaller.width = Math.max(1, Math.round(canvas.width * .7));
      smaller.height = Math.max(1, Math.round(canvas.height * .7));
      smaller.getContext('2d')!.drawImage(canvas, 0, 0, smaller.width, smaller.height);
      png = smaller.toDataURL('image/png');
    }
    const level = blankLevel();
    level.calibrated = false;
    level.base_image = {data: png, x: 0, y: 0, width: width * .05, height: height * .05};
    return level;
  } catch (error) {
    if (error instanceof Error) {
      if (error.name === 'PasswordException') throw Error('Le PDF est protégé par mot de passe.');
      if (['InvalidPDFException', 'FormatError', 'UnknownErrorException'].includes(error.name)) {
        throw Error('Cette page PDF est illisible. Vérifiez le fichier ou ouvrez-le avec le serveur CAO.');
      }
    }
    throw error;
  } finally {
    await task.destroy();
  }
}
