import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import type { NoteImageCrop } from '@tarry/client';
import type { OutgoingAttachment } from '@/data/ports';

/** The longest edge a picture keeps in a note, as on the PC: light on every device and in an exported file. */
export const NOTE_PICTURE_MAX_EDGE = 2000;

/**
 * A picked photo made ready for a note: at most 2000 px, and a JPEG, because the phone's own format (HEIC) does not
 * show on a Windows PC. Small PNG, GIF and WebP pictures stay as they are. Anything that cannot be read is sent as picked.
 */
export async function prepareNotePicture(file: OutgoingAttachment): Promise<OutgoingAttachment> {
  if (file.mimeType === 'image/gif') return file;
  try {
    const context = ImageManipulator.manipulate(file.uri);
    const full = await context.renderAsync();
    const big = Math.max(full.width, full.height) > NOTE_PICTURE_MAX_EDGE;
    if (!big && (file.mimeType === 'image/png' || file.mimeType === 'image/webp') && (file.size ?? 0) <= 1_500_000) return file;
    const image = big ? await context.resize(full.width >= full.height ? { width: NOTE_PICTURE_MAX_EDGE } : { height: NOTE_PICTURE_MAX_EDGE }).renderAsync() : full;
    const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
    return { ...file, uri: saved.uri, name: `${file.name.replace(/\.[^.]+$/, '')}.jpg`, mimeType: 'image/jpeg', size: null };
  } catch {
    return file;
  }
}

let cuts = 0;

/** The part of a picture a note shows, as a `data:` URL of its own; null when the phone cannot read it. */
export async function cutPicture(url: string, crop: NoteImageCrop): Promise<string | null> {
  const m = /^data:([^;,]+);base64,(.+)$/s.exec(url);
  if (!m) return null;
  // the image module reads files, not data URLs, on every platform
  const file = new File(Paths.cache, `note-cut-${Date.now()}-${cuts++}`);
  try {
    file.create();
    await file.write(m[2]!, { encoding: 'base64' });
    const context = ImageManipulator.manipulate(file.uri);
    const { width, height } = await context.renderAsync();
    const originX = Math.min(width - 1, Math.round((crop.x / 100) * width));
    const originY = Math.min(height - 1, Math.round((crop.y / 100) * height));
    const part = {
      originX,
      originY,
      width: Math.max(1, Math.min(width - originX, Math.round((crop.w / 100) * width))),
      height: Math.max(1, Math.min(height - originY, Math.round((crop.h / 100) * height))),
    };
    const jpeg = m[1] === 'image/jpeg';
    const saved = await (await context.crop(part).renderAsync()).saveAsync({ format: jpeg ? SaveFormat.JPEG : SaveFormat.PNG, compress: 0.9, base64: true });
    return saved.base64 ? `data:${jpeg ? 'image/jpeg' : 'image/png'};base64,${saved.base64}` : null;
  } catch {
    return null;
  } finally {
    if (file.exists) file.delete();
  }
}
