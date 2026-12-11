/** A bare address: what a browser's "copy image" puts next to the picture. */
const ONLY_URL = /^https?:\/\/\S+$/;
/** The name the webview gives picture data that never was a file (a screen capture, a copied picture). */
const UNNAMED = /^image\.(\w+)$/i;

const two = (n: number) => String(n).padStart(2, '0');
const stamp = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`;

function filesOf(data: DataTransfer): File[] {
  const direct = Array.from(data.files ?? []);
  if (direct.length > 0) return direct;
  return Array.from(data.items ?? []).flatMap((it) => {
    const f = it.kind === 'file' ? it.getAsFile() : null;
    return f ? [f] : [];
  });
}

/**
 * The files a paste should attach, or none when the paste is text.
 *
 * A screen capture, a copied picture and a file copied in Finder are attached. Text copied from a document
 * (a spreadsheet, a word processor) also carries a picture of itself: there the words are what was meant, so
 * nothing is attached and the text goes into the box as usual.
 *
 * A capture has no name of its own; it gets `label` and the time, so two of them never share a name.
 */
export function pastedFiles(data: DataTransfer | null, label: string, now: Date = new Date()): File[] {
  if (!data) return [];
  const files = filesOf(data);
  if (files.length === 0) return [];
  const types = Array.from(data.types ?? []);
  const text = data.getData('text/plain').trim();
  const rich = types.includes('text/html') || types.includes('text/rtf');
  if (text !== '' && rich && !ONLY_URL.test(text)) return [];
  let unnamed = 0;
  return files.map((f) => {
    const m = UNNAMED.exec(f.name);
    if (!m || !f.type.startsWith('image/')) return f;
    unnamed++;
    const name = `${label} ${stamp(now)}${unnamed > 1 ? ` (${unnamed})` : ''}.${m[1]!.toLowerCase()}`;
    return new File([f], name, { type: f.type, lastModified: now.getTime() });
  });
}
