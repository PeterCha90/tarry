import * as Clipboard from 'expo-clipboard';

/** Put text on the system clipboard. False when the system did not take it. */
export async function copyText(text: string): Promise<boolean> {
  try {
    return await Clipboard.setStringAsync(text);
  } catch {
    return false;
  }
}
