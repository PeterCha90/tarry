import type { ReactNode } from 'react';
import type { AnnoKitProvider } from '@joinearlybird/annokit';

/**
 * AnnoKit, the dev-only "tap an element, leave a note for the coding agent" overlay (docs/annokit.md).
 *
 * The package is only `require`d under `__DEV__`: release builds inline `__DEV__ = false`, Metro folds the branch
 * away, and the package never reaches the store bundle (a static import would ship it, inert). In dev builds it
 * stays a no-op until EXPO_PUBLIC_ANNOKIT_ENDPOINT and EXPO_PUBLIC_ANNOKIT_SESSION_ID are set and the server answers.
 */
export const DevAnnoKit: (props: { children: ReactNode }) => ReactNode = __DEV__
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    (require('@joinearlybird/annokit') as { AnnoKitProvider: typeof AnnoKitProvider }).AnnoKitProvider
  : ({ children }) => children;
