import { useEffect } from 'react';
import { useAuth, useProfile } from '@/data/hooks';
import { applyAppIcon, decideAppIcon } from './appIcon';

/** Keeps the launcher icon in step with the agent profile's preset (mount once under the data provider). */
export function AppIconEffect() {
  const { status } = useAuth();
  const { agent } = useProfile();
  const presetId = agent?.preset_id ?? null;
  const imageUrl = agent?.image_url ?? null;
  const hasAgent = !!agent;

  useEffect(() => {
    void applyAppIcon(decideAppIcon(status, hasAgent ? { preset_id: presetId, image_url: imageUrl } : null));
  }, [status, hasAgent, presetId, imageUrl]);

  return null;
}
