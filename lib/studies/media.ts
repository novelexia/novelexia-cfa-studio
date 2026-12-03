import { validPng } from './figures';

export async function imagePNG(file: Blob, maxSide = 860): Promise<string> {
  if (file.size > 12_000_000) throw Error('Choisissez une image de moins de 12 Mo.');
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw Error('Formats acceptés · PNG, JPEG et WebP.');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return downsample(img, maxSide);
  } finally {
    URL.revokeObjectURL(url);
  }
}
export function downsample(img: HTMLImageElement, maxSide: number) {
  const canvas = document.createElement('canvas');
  for (let side = maxSide; side >= 120; side = Math.floor(side * 0.75)) {
    const ratio = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
    canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('Lecture de l’image indisponible.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL('image/png');
    if (validPng(png)) return png;
  }
  throw Error('Image trop volumineuse après redimensionnement.');
}
export function pngBytes(src: string) {
  return Uint8Array.from(atob(src.split(',')[1]), (c) => c.charCodeAt(0));
}
