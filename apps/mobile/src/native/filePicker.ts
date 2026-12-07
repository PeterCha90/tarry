import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { t } from '@/i18n';
import type { OutgoingAttachment, Result } from '@/data/ports';

/** FILE-7: 100 MB per file. */
export const MAX_FILE_BYTES = 100 * 1024 * 1024;

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null) return '';
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

export function checkFileSize(size: number | null | undefined): Result {
  if (size != null && size > MAX_FILE_BYTES) {
    return { ok: false, error: t('errors.fileTooLarge', { size: formatBytes(size) }) };
  }
  return { ok: true, value: undefined };
}

type Picked = Result<OutgoingAttachment | null>;

/** Document picker: any file type, copied to cache so it can be uploaded. */
export async function pickDocument(): Promise<Picked> {
  const res = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false });
  if (res.canceled) return { ok: true, value: null };
  const f = res.assets[0];
  if (!f) return { ok: true, value: null };
  const size = checkFileSize(f.size);
  if (!size.ok) return size;
  return {
    ok: true,
    value: {
      name: f.name,
      uri: f.uri,
      mimeType: f.mimeType ?? null,
      size: f.size ?? null,
      kind: f.mimeType?.startsWith('image/') ? 'image' : 'file',
    },
  };
}

/** Photo library picker. */
export async function pickImage(): Promise<Picked> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return { ok: false, error: t('errors.photoPermission') };
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.9 });
  if (res.canceled) return { ok: true, value: null };
  const a = res.assets[0];
  if (!a) return { ok: true, value: null };
  const size = checkFileSize(a.fileSize);
  if (!size.ok) return size;
  return {
    ok: true,
    value: {
      name: a.fileName ?? `photo-${Date.now()}.jpg`,
      uri: a.uri,
      mimeType: a.mimeType ?? 'image/jpeg',
      size: a.fileSize ?? null,
      kind: 'image',
    },
  };
}

/** Camera capture. */
export async function takePhoto(): Promise<Picked> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) return { ok: false, error: t('errors.cameraPermission') };
  const res = await ImagePicker.launchCameraAsync({ quality: 0.9 });
  if (res.canceled) return { ok: true, value: null };
  const a = res.assets[0];
  if (!a) return { ok: true, value: null };
  return {
    ok: true,
    value: { name: a.fileName ?? `photo-${Date.now()}.jpg`, uri: a.uri, mimeType: a.mimeType ?? 'image/jpeg', size: a.fileSize ?? null, kind: 'image' },
  };
}

/** Square-cropped image for the agent profile picture (PROF-2). */
export async function pickAvatarImage(): Promise<Result<string | null>> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) return { ok: false, error: t('errors.photoPermission') };
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.85 });
  if (res.canceled) return { ok: true, value: null };
  return { ok: true, value: res.assets[0]?.uri ?? null };
}
