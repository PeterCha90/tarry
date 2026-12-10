import { Platform } from 'react-native';
import { decodeText, MAX_PREVIEW_CHARS, previewKind } from './previewKind';

describe('previewKind', () => {
  it('pictures, PDFs, Markdown and text files open in place', () => {
    expect(previewKind('사진.PNG', null)).toBe('image');
    expect(previewKind('a.jpeg', 'image/jpeg')).toBe('image');
    expect(previewKind('IMG_1.heic', 'image/heic')).toBe('image');
    expect(previewKind('계약서.pdf', null)).toBe('pdf');
    expect(previewKind('README.md', '')).toBe('markdown');
    expect(previewKind('notes.markdown', null)).toBe('markdown');
    expect(previewKind('회의록.txt', 'text/plain')).toBe('text');
  });

  it('everything else has no preview', () => {
    expect(previewKind('가계부.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBeNull();
    expect(previewKind('archive.zip', 'application/zip')).toBeNull();
    expect(previewKind('data.csv', 'text/csv')).toBeNull();
    expect(previewKind('run.log', 'text/plain')).toBeNull();
  });

  it('a name without an ending goes by the reported type', () => {
    expect(previewKind('scan', 'application/pdf')).toBe('pdf');
    expect(previewKind('notes', 'text/plain; charset=utf-8')).toBe('text');
    expect(previewKind('notes', 'text/markdown')).toBe('markdown');
    expect(previewKind('blob', null)).toBeNull();
  });

  it('a PDF has no preview where the web view cannot draw one', () => {
    const os = Platform.OS;
    Platform.OS = 'android';
    try {
      expect(previewKind('계약서.pdf', 'application/pdf')).toBeNull();
      expect(previewKind('scan', 'application/pdf')).toBeNull();
      expect(previewKind('회의록.txt', null)).toBe('text');
    } finally {
      Platform.OS = os;
    }
  });
});

describe('decodeText', () => {
  it('reads UTF-8, with or without a byte order mark', () => {
    expect(decodeText(new TextEncoder().encode('안녕 hello 🐶'))).toEqual({ text: '안녕 hello 🐶', cut: false });
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69])).text).toBe('hi');
  });

  it('falls back to the Korean Windows encoding when the bytes are not UTF-8', () => {
    // "한글" in EUC-KR
    expect(decodeText(new Uint8Array([0xc7, 0xd1, 0xb1, 0xdb])).text).toBe('한글');
  });

  it('still shows the readable part when no decoder knows the bytes', () => {
    const real = globalThis.TextDecoder;
    // an engine without the Korean Windows table
    (globalThis as { TextDecoder?: unknown }).TextDecoder = undefined;
    try {
      expect(decodeText(new Uint8Array([0x68, 0x69, 0xff, 0x21])).text).toBe('hi�!');
    } finally {
      globalThis.TextDecoder = real;
    }
  });

  it('reads UTF-16 by its byte order mark', () => {
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00])).text).toBe('hi');
    expect(decodeText(new Uint8Array([0xfe, 0xff, 0x00, 0x68, 0x00, 0x69])).text).toBe('hi');
  });

  it('cuts a very long text and says so', () => {
    const r = decodeText(new TextEncoder().encode('a'.repeat(MAX_PREVIEW_CHARS + 10)));
    expect(r.cut).toBe(true);
    expect(r.text).toHaveLength(MAX_PREVIEW_CHARS);
  });

  it('a cut in the middle of a character is not mistaken for a broken file', () => {
    // 3 bytes per character: the byte limit (4 per allowed character) falls inside one
    const r = decodeText(new TextEncoder().encode('가'.repeat(MAX_PREVIEW_CHARS * 2)));
    expect(r.cut).toBe(true);
    expect(r.text).toBe('가'.repeat(MAX_PREVIEW_CHARS));
  });
});
