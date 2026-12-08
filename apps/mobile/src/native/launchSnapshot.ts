import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';

/** Bump when the native launch screen changes, so phones that cached the old one clear it once more. */
const LAUNCH_SCREEN_REV = 2;

/**
 * iOS keeps a picture of the launch screen in Library/SplashBoard and can keep showing it after an update
 * (the old dog splash). Deleting that folder makes iOS draw the current launch screen next time.
 * Runs once per LAUNCH_SCREEN_REV.
 */
export function clearStaleLaunchSnapshot(): void {
  if (Platform.OS !== 'ios') return;
  try {
    const marker = new File(Paths.document, `.launch-screen-${LAUNCH_SCREEN_REV}`);
    if (marker.exists) return;
    const splashBoard = new Directory(Paths.cache.parentDirectory, 'SplashBoard');
    if (splashBoard.exists) splashBoard.delete();
    marker.create();
  } catch {
    // best effort: the worst case is one more launch with the old picture
  }
}
