import { Platform } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { A4_POINTS } from '@tarry/notepad-editor/bridge';

/** A local file as a `data:` URL (base64), for a page that shows it in an `<img>`. */
export async function fileToDataUrl(uri: string, mime: string): Promise<string> {
  return `data:${mime};base64,${await new File(uri).base64()}`;
}

/**
 * How much smaller a page must be drawn here. iOS takes a CSS pixel for a point (1/72 inch, not 1/96), but lays the
 * page out 1.25 times as wide as the paper and shrinks the result to fit: 0.75 * 1.25.
 */
export const PRINT_ZOOM = Platform.OS === 'ios' ? 0.9375 : 1;

/** Prints an HTML page to an A4 PDF called `name` in the cache folder and opens the share sheet for it. */
export async function sharePdf(name: string, html: string): Promise<void> {
  const { width, height, marginX, marginY } = A4_POINTS;
  const printed = await Print.printToFileAsync({ html, width, height, textZoom: 100, margins: { left: marginX, right: marginX, top: marginY, bottom: marginY } });
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  await new File(printed.uri).move(file);
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
}

/** Writes `text` (UTF-8) to `name` in the cache folder and opens the share sheet for it. */
export async function shareTextFile(name: string, text: string, mimeType = 'text/markdown'): Promise<void> {
  const file = new File(Paths.cache, name);
  if (!file.exists) file.create();
  await file.write(text, { encoding: 'utf8' });
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType });
}
