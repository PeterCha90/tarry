import { useEffect } from 'react';
import { useAuth, useProfile } from '@/data/hooks';
import { decideAppIcon, requestAppIcon } from './appIcon';

/** Keeps the launcher icon in step with the agent profile's preset (mount once under the data provider). */
export function AppIconEffect() {
  const { status } = useAuth();
  const { agent } = useProfile();
  const presetId = agent?.preset_id ?? null;
  const imageUrl = agent?.image_url ?? null;
  // Until the profile arrives the data layer hands out a stand-in agent (no user id, preset dog-01).
  // Treating it as real switched the icon to dog-01 on the way to the user's own dog.
  const hasAgent = !!agent?.user_id;

  useEffect(() => {
    void requestAppIcon(decideAppIcon(status, hasAgent ? { preset_id: presetId, image_url: imageUrl } : null));
  }, [status, hasAgent, presetId, imageUrl]);

  return null;
}
