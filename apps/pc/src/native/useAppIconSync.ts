import { useEffect, useMemo } from 'react';
import { useAuth, useProfile } from '../data/hooks';
import { useNative } from '../data/provider';
import { createAppIconSync, decideAppIcon } from './appIcon';

/** Mount once under the providers: keeps the Dock/window icon in step with the agent profile and auth state. */
export function useAppIconSync(): void {
  const native = useNative();
  const { state } = useAuth();
  const { profile } = useProfile();
  const sync = useMemo(() => createAppIconSync(native, { onError: (e) => console.warn('[app-icon]', e) }), [native]);
  useEffect(() => () => sync.dispose(), [sync]);

  const presetId = profile?.agent.preset_id ?? null;
  const imageUrl = profile?.agent.image_url ?? null;
  const hasAgent = !!profile;
  const status = state.status;
  useEffect(() => {
    sync.update(decideAppIcon(status, hasAgent ? { preset_id: presetId, image_url: imageUrl } : null));
  }, [sync, status, hasAgent, presetId, imageUrl]);
}
