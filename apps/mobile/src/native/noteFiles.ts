import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

/** A local file as a `data:` URL (base64), for a page that shows it in an `<img>`. */
export async function fileToDataUrl(uri: string, mime: string): Promise<string> {
  return `data:${mime};base64,${await new File(uri).base64()}`;
}

/** Writes `text` (UTF-8) to `name` in the cache folder and opens the share sheet for it. */
export async function shareTextFile(name: string, text: string, mimeType = 'text/markdown'): Promise<void> {
  const file = new File(Paths.cache, name);
  if (!file.exists) file.create();
  await file.write(text, { encoding: 'utf8' });
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType });
}
