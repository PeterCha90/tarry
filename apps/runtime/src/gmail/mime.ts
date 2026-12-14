/** Outgoing mail (RFC 2822 / 2047) and reading of Gmail API message payloads. */

export class MailAddressError extends Error {
  constructor(readonly value: string) {
    super(`not an email address: ${value}`);
    this.name = 'MailAddressError';
  }
}

const ADDR = /^[^\s<>@,;:"()[\]\\]+@[^\s<>@,;:"()[\]\\]+\.[^\s<>@,;:"()[\]\\]+$/;

/**
 * One address. `Name <a@b.c>` is accepted and reduced to `a@b.c` (names in headers are an injection surface);
 * anything else that is not a plain address throws.
 */
export function normalizeAddress(raw: string): string {
  const v = raw.trim();
  const m = /<([^<>]+)>\s*$/.exec(v);
  const addr = (m ? (m[1] as string) : v).trim();
  if (addr.length > 254 || !ADDR.test(addr)) throw new MailAddressError(v.slice(0, 80));
  return addr;
}

export const normalizeAddresses = (list: string[] | undefined): string[] => (list ?? []).map(normalizeAddress);

const NON_ASCII = /[^\x20-\x7e]/;

/** RFC 2047 base64 UTF-8 encoded words, each kept under 75 characters. */
export function encodeHeaderText(text: string): string {
  const t = text.replace(/[\r\n]+/g, ' ').trim();
  if (!NON_ASCII.test(t)) return t;
  const words: string[] = [];
  let cur = '';
  for (const ch of t) {
    if (Buffer.byteLength(cur + ch, 'utf8') > 42) {
      words.push(cur);
      cur = '';
    }
    cur += ch;
  }
  if (cur) words.push(cur);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w, 'utf8').toString('base64')}?=`).join('\r\n ');
}

/** Single-line header value (no CR/LF can get in). */
const oneLine = (s: string) => s.replace(/[\r\n]+/g, ' ').trim();

export interface MimeInput {
  from?: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  body: string;
  inReplyTo?: string;
  references?: string;
}

export function buildMime(i: MimeInput): string {
  const h: string[] = [];
  if (i.from) h.push(`From: ${normalizeAddress(i.from)}`);
  h.push(`To: ${i.to.join(', ')}`);
  if (i.cc?.length) h.push(`Cc: ${i.cc.join(', ')}`);
  if (i.bcc?.length) h.push(`Bcc: ${i.bcc.join(', ')}`);
  h.push(`Subject: ${encodeHeaderText(i.subject)}`);
  if (i.inReplyTo) h.push(`In-Reply-To: ${oneLine(i.inReplyTo)}`);
  if (i.references) h.push(`References: ${oneLine(i.references)}`);
  h.push('MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64');
  const body = i.body.replace(/\r\n|\r|\n/g, '\r\n');
  const b64 = Buffer.from(body, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n');
  return `${h.join('\r\n')}\r\n\r\n${b64}`;
}

export const toBase64Url = (s: string): string => Buffer.from(s, 'utf8').toString('base64url');

/** "Re: " unless the subject already starts with it. */
export function replySubject(subject: string): string {
  const s = subject.trim();
  return /^re:/i.test(s) ? s : `Re: ${s}`;
}

// ---- reading --------------------------------------------------------------

export interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: Array<{ name: string; value: string }>;
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailPart[];
}
export interface GmailMessage {
  id: string;
  threadId?: string;
  labelIds?: string[];
  snippet?: string;
  payload?: GmailPart;
}

export function header(part: GmailPart | undefined, name: string): string {
  const n = name.toLowerCase();
  return decodeEncodedWords(part?.headers?.find((h) => h.name.toLowerCase() === n)?.value ?? '');
}

/** `=?charset?B|Q?...?=` words (headers from other mail programs). */
export function decodeEncodedWords(v: string): string {
  if (!v.includes('=?')) return v;
  const joined = v.replace(/(\?=)\s+(=\?)/g, '$1$2');
  return joined.replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (whole, cs: string, enc: string, text: string) => {
    try {
      const bytes =
        enc.toUpperCase() === 'B'
          ? Buffer.from(text, 'base64')
          : Buffer.from(text.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_m, x: string) => String.fromCharCode(parseInt(x, 16))), 'latin1');
      return new TextDecoder(cs).decode(bytes);
    } catch {
      return whole;
    }
  });
}

function decodeBody(part: GmailPart): string {
  const data = part.body?.data;
  if (!data) return '';
  const bytes = Buffer.from(data, 'base64url');
  const cs = /charset="?([\w-]+)"?/i.exec(header(part, 'content-type'))?.[1] ?? 'utf-8';
  try {
    return new TextDecoder(cs).decode(bytes);
  } catch {
    return bytes.toString('utf8');
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function stripHtml(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const code = e[1]?.toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function collect(part: GmailPart, out: { plain: string[]; html: string[]; files: Array<{ name: string; size: number; mimeType: string }> }): void {
  const type = (part.mimeType ?? '').toLowerCase();
  if (part.filename) {
    out.files.push({ name: part.filename, size: part.body?.size ?? 0, mimeType: part.mimeType ?? '' });
  } else if (type === 'text/plain') out.plain.push(decodeBody(part));
  else if (type === 'text/html') out.html.push(decodeBody(part));
  for (const p of part.parts ?? []) collect(p, out);
}

export interface ParsedMessage {
  id: string;
  threadId: string;
  from: string;
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  date: string;
  snippet: string;
  unread: boolean;
  body: string;
  attachments: Array<{ name: string; size: number; mimeType: string }>;
}

/** text/plain preferred; stripped text/html when there is none. */
export function parseMessage(m: GmailMessage): ParsedMessage {
  const out = { plain: [] as string[], html: [] as string[], files: [] as Array<{ name: string; size: number; mimeType: string }> };
  if (m.payload) collect(m.payload, out);
  const plain = out.plain.join('\n').trim();
  const body = plain || stripHtml(out.html.join('\n'));
  return {
    id: m.id,
    threadId: m.threadId ?? m.id,
    from: header(m.payload, 'from'),
    to: header(m.payload, 'to'),
    cc: header(m.payload, 'cc'),
    bcc: header(m.payload, 'bcc'),
    subject: header(m.payload, 'subject'),
    date: header(m.payload, 'date'),
    snippet: (m.snippet ?? '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&'),
    unread: (m.labelIds ?? []).includes('UNREAD'),
    body,
    attachments: out.files,
  };
}
