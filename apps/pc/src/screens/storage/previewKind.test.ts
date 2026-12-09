import { describe, expect, it } from 'vitest';
import { decodeText, MAX_PREVIEW_CHARS, previewKind } from './previewKind';

describe('previewKind', () => {
  it('pictures, PDFs, Markdown and text files open in place', () => {
    expect(previewKind('사진.PNG', null)).toBe('image');
    expect(previewKind('a.jpeg', 'image/jpeg')).toBe('image');
    expect(previewKind('계약서.pdf', null)).toBe('pdf');
    expect(previewKind('README.md', '')).toBe('markdown');
    expect(previewKind('notes.markdown', null)).toBe('markdown');
    expect(previewKind('회의록.txt', 'text/plain')).toBe('text');
  });

  it('everything else has no preview', () => {
    expect(previewKind('가계부.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBeNull();
    expect(previewKind('archive.zip', 'application/zip')).toBeNull();
    // a picture the webview cannot draw, and text-like files nobody asked to preview
    expect(previewKind('IMG_1.heic', 'image/heic')).toBeNull();
    expect(previewKind('data.csv', 'text/csv')).toBeNull();
    expect(previewKind('run.log', 'text/plain')).toBeNull();
  });

  it('a name without an ending goes by the reported type', () => {
    expect(previewKind('scan', 'application/pdf')).toBe('pdf');
    expect(previewKind('notes', 'text/plain; charset=utf-8')).toBe('text');
    expect(previewKind('notes', 'text/markdown')).toBe('markdown');
    expect(previewKind('blob', null)).toBeNull();
  });
});

describe('decodeText', () => {
  it('reads UTF-8, with or without a byte order mark', () => {
    expect(decodeText(new TextEncoder().encode('안녕 hello'))).toEqual({ text: '안녕 hello', cut: false });
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69])).text).toBe('hi');
  });

  it('falls back to the Korean Windows encoding when the bytes are not UTF-8', () => {
    // "한글" in EUC-KR
    expect(decodeText(new Uint8Array([0xc7, 0xd1, 0xb1, 0xdb])).text).toBe('한글');
  });

  it('reads UTF-16 by its byte order mark', () => {
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00])).text).toBe('hi');
  });

  it('cuts a very long text and says so', () => {
    const r = decodeText(new TextEncoder().encode('a'.repeat(MAX_PREVIEW_CHARS + 10)));
    expect(r.cut).toBe(true);
    expect(r.text).toHaveLength(MAX_PREVIEW_CHARS);
  });
});
