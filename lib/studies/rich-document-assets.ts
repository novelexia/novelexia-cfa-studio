import type { JSONContent } from '@tiptap/core';
import type { Study } from './model';
import { uid } from '../scene';
import { resolveImage } from './document';
import { validPng } from './figures';
import { downsample } from './media';

async function snapshotPNG(url: string): Promise<string> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return downsample(image, 2400);
}

/** A kept annex must remain visible even after its source floor/lot leaves the study scope. */
export async function preserveDetachedPlans(before: Study, next: Study, rasterize: (url: string) => Promise<string> = snapshotPNG): Promise<Study> {
  if (!next.document) return next;
  const images = { ...next.images };
  let changed = false;
  const content: JSONContent[] = [];
  const snapshots = new Map<string, string>();
  for (const node of next.document.content.content ?? []) {
    const path = String(node.attrs?.src ?? '');
    const sheetId = typeof node.attrs?.sheetId === 'string' ? node.attrs.sheetId : undefined;
    if (node.type !== 'image' || !/^figures\/plan-[1-9]\d*(?:-[A-Z_]+)?\.svg$/.test(path) || resolveImage(next, path, sheetId)) {
      content.push(node);
      continue;
    }
    const old = resolveImage(before, path, sheetId);
    if (!old) throw Error('Le plan conservé n’est plus disponible. Annulez l’actualisation pour retrouver le dossier précédent.');
    const key = (sheetId ?? '') + ':' + path;
    let src = snapshots.get(key);
    if (!src) {
      if (Object.keys(images).length >= 80) throw Error('La conservation de ce plan dépasserait la limite de 80 images. Exportez le dossier avant de modifier ce périmètre.');
      const png = await rasterize(old.url);
      if (!validPng(png)) throw Error('Le plan n’a pas pu être conservé. Le dossier précédent reste intact.');
      src = 'images/' + uid('plan') + '.png';
      images[src] = png;
      snapshots.set(key, src);
    }
    content.push({ ...node, attrs: { ...node.attrs, src } });
    changed = true;
  }
  return changed ? { ...next, images, document: { ...next.document, content: { ...next.document.content, content } } } : next;
}
