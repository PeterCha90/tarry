import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';

/** The puppy's picture as a local file. expo-gl uploads it as a texture straight from `localUri`. */
export function loadPage() {
  return Asset.fromModule(require('@tarry/pet/assets/puppy.png')).downloadAsync();
}

/** The atlas is a text asset, so it is read from its local file. */
export async function loadAtlas(): Promise<string> {
  const asset = await Asset.fromModule(require('@tarry/pet/assets/puppy.atlas')).downloadAsync();
  return new File(asset.localUri!).text();
}
