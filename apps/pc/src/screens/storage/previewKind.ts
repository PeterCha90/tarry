import { isThumbImage } from '../../lib/attachmentLocal';

/** What the app can show in place, before anything is saved to Downloads. Everything else downloads straight away. */
export type PreviewKind = 'image' | 'pdf' | 'markdown' | 'text';

const ext = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

/** null: no preview, clicking the file downloads it like before. The file name wins over the reported type. */
export function previewKind(name: string, mime: string | null | undefined): PreviewKind | null {
  const e = ext(name);
  const m = (mime ?? '').toLowerCase().split(';')[0]!.trim();
  if (isThumbImage(name, mime)) return 'image';
  if (e === 'pdf') return 'pdf';
  if (e === 'md' || e === 'markdown') return 'markdown';
  if (e === 'txt') return 'text';
  // a name without a known ending: go by the type the sender reported
  if (m === 'application/pdf') return 'pdf';
  if (m === 'text/markdown') return 'markdown';
  if (m === 'text/plain' && e === '') return 'text';
  return null;
}

/** A longer text is cut here: the preview is for a look, the whole file is one click away. */
export const MAX_PREVIEW_CHARS = 300_000;

/**
 * Text files carry no label saying how they were written. Try UTF-8 first (strictly), then the
 * encoding older Korean Windows programs save in, so a 메모장 file does not come out as noise.
 */
export function decodeText(bytes: Uint8Array): { text: string; cut: boolean } {
  let text: string;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = new TextDecoder('utf-16le').decode(bytes);
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = new TextDecoder('utf-16be').decode(bytes);
  else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      try {
        text = new TextDecoder('euc-kr').decode(bytes);
      } catch {
        text = new TextDecoder('utf-8').decode(bytes);
      }
    }
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.length <= MAX_PREVIEW_CHARS) return { text, cut: false };
  return { text: text.slice(0, MAX_PREVIEW_CHARS), cut: true };
}
