import type { FileTransfer } from '@tarry/shared';
import { attachmentFromTransfer } from '@/data/clientPorts';
import { attachmentIcon } from './openAttachment';
import { presetForIconName } from './appIcon';

const NOW = Date.parse('2026-12-08T12:00:00Z');
const row = (over: Partial<FileTransfer>): FileTransfer => ({
  id: '11111111-1111-4111-8111-111111111111',
  user_id: '22222222-2222-4222-8222-222222222222',
  r2_key: 'k',
  file_name: '회의록.pdf',
  mime_type: 'application/pdf',
  size: 52_000,
  uploader_device_id: null,
  target_device_ids: [],
  acked_device_ids: [],
  expires_at: '2026-12-10T00:00:00Z',
  created_at: '2026-12-08T00:00:00Z',
  updated_at: '2026-12-08T00:00:00Z',
  ...over,
});

describe('attachmentFromTransfer', () => {
  it('uses the file row for name, size and type', () => {
    const r = row({});
    const a = attachmentFromTransfer(r.id, new Map([[r.id, r]]), NOW);
    expect(a).toMatchObject({ name: '회의록.pdf', size: 52_000, mimeType: 'application/pdf', kind: 'file', transfer: 'ready' });
  });

  it('marks images, and expired or purged files', () => {
    const img = row({ mime_type: 'image/png', file_name: 'a.png' });
    expect(attachmentFromTransfer(img.id, new Map([[img.id, img]]), NOW).kind).toBe('image');
    const old = row({ expires_at: '2026-12-01T00:00:00Z' });
    expect(attachmentFromTransfer(old.id, new Map([[old.id, old]]), NOW).transfer).toBe('expired');
    expect(attachmentFromTransfer(old.id, new Map(), NOW).transfer).toBe('expired');
  });

  it('stays ready with a generic name while the file list has not loaded', () => {
    expect(attachmentFromTransfer('x', null, NOW)).toMatchObject({ transfer: 'ready', size: null });
  });
});

describe('attachmentIcon', () => {
  it('picks an icon by MIME type, then by extension', () => {
    expect(attachmentIcon('image/jpeg', 'x')).toBe('image-outline');
    expect(attachmentIcon(null, 'report.PDF')).toBe('document-text-outline');
    expect(attachmentIcon('application/zip', 'a.zip')).toBe('archive-outline');
    expect(attachmentIcon(null, 'blob')).toBe('document-outline');
  });
});

describe('presetForIconName', () => {
  it('maps the alternate icon name back to its dog preset', () => {
    expect(presetForIconName('Dog03')).toBe('dog-03');
    expect(presetForIconName('Dog10')).toBe('dog-10');
    expect(presetForIconName('Dog11')).toBe('dog-11');
    expect(presetForIconName('Dog12')).toBeNull();
    expect(presetForIconName(null)).toBeNull();
    expect(presetForIconName('Other')).toBeNull();
  });
});
