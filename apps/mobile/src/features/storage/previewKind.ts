import { Platform } from 'react-native';
import { attachmentIcon } from '@/native/openAttachment';

/** What the app can show in place. Everything else goes to the share sheet, like before. Same rules as the PC app. */
export type PreviewKind = 'image' | 'pdf' | 'markdown' | 'text';

const ext = (name: string) => (name.includes('.') ? name.split('.').pop()!.toLowerCase() : '');

/** null: no preview. The file name wins over the reported type. */
export function previewKind(name: string, mime: string | null | undefined): PreviewKind | null {
  const e = ext(name);
  const m = (mime ?? '').toLowerCase().split(';')[0]!.trim();
  if (attachmentIcon(mime ?? null, name) === 'image-outline') return 'image';
  // a PDF is drawn by the system web view, which only iOS can do
  const pdf = Platform.OS === 'ios' ? 'pdf' : null;
  if (e === 'pdf') return pdf;
  if (e === 'md' || e === 'markdown') return 'markdown';
  if (e === 'txt') return 'text';
  // a name without a known ending: go by the type the sender reported
  if (m === 'application/pdf') return pdf;
  if (m === 'text/markdown') return 'markdown';
  if (m === 'text/plain' && e === '') return 'text';
  return null;
}

/** A longer text is cut here: the preview is for a look, the whole file is one tap away (share). */
export const MAX_PREVIEW_CHARS = 100_000;
/** Bytes read into the preview at most: enough for MAX_PREVIEW_CHARS whatever the encoding. */
const MAX_PREVIEW_BYTES = MAX_PREVIEW_CHARS * 4;

function fromUnits(units: number[]): string {
  let out = '';
  for (let i = 0; i < units.length; i += 8192) out += String.fromCharCode(...units.slice(i, i + 8192));
  return out;
}

function utf16(b: Uint8Array, end: number, little: boolean): string {
  const units: number[] = [];
  for (let i = 2; i + 1 < end; i += 2) units.push(little ? b[i]! | (b[i + 1]! << 8) : (b[i]! << 8) | b[i + 1]!);
  return fromUnits(units);
}

/**
 * UTF-8 by hand (the phone's JS engine has no decoder for every encoding). Strict: null as soon as a byte does not
 * fit. Not strict: the bad byte becomes "�". A sequence broken off by the cut at `end` is dropped, not an error.
 */
function utf8(b: Uint8Array, end: number, strict: boolean, cutShort: boolean): string | null {
  const units: number[] = [];
  let i = 0;
  while (i < end) {
    const c = b[i]!;
    if (c < 0x80) {
      units.push(c);
      i += 1;
      continue;
    }
    const need = c >= 0xc2 && c <= 0xdf ? 1 : c >= 0xe0 && c <= 0xef ? 2 : c >= 0xf0 && c <= 0xf4 ? 3 : 0;
    let cp = need === 1 ? c & 0x1f : need === 2 ? c & 0x0f : c & 0x07;
    let ok = need > 0;
    if (ok && i + need >= end) {
      if (cutShort) break;
      ok = false;
    }
    for (let k = 1; ok && k <= need; k += 1) {
      const n = b[i + k]!;
      if (n < 0x80 || n > 0xbf) ok = false;
      else cp = (cp << 6) | (n & 0x3f);
    }
    const min = need === 1 ? 0x80 : need === 2 ? 0x800 : 0x10000;
    if (ok && (cp < min || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff))) ok = false;
    if (!ok) {
      if (strict) return null;
      units.push(0xfffd);
      i += 1;
      continue;
    }
    if (cp < 0x10000) units.push(cp);
    else units.push(0xd800 + ((cp - 0x10000) >> 10), 0xdc00 + ((cp - 0x10000) & 0x3ff));
    i += need + 1;
  }
  return fromUnits(units);
}

/**
 * Text files carry no label saying how they were written. Try UTF-8 first (strictly), then the encoding older
 * Korean Windows programs save in (when this engine can read it), so a 메모장 file does not come out as noise.
 */
export function decodeText(bytes: Uint8Array): { text: string; cut: boolean } {
  const end = Math.min(bytes.length, MAX_PREVIEW_BYTES);
  const short = end < bytes.length;
  let text: string;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = utf16(bytes, end, true);
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = utf16(bytes, end, false);
  else {
    let t = utf8(bytes, end, true, short);
    if (t === null) {
      try {
        t = new TextDecoder('euc-kr').decode(bytes.subarray(0, end));
      } catch {
        t = utf8(bytes, end, false, short);
      }
    }
    text = t ?? '';
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.length <= MAX_PREVIEW_CHARS) return { text, cut: short };
  return { text: text.slice(0, MAX_PREVIEW_CHARS), cut: true };
}
