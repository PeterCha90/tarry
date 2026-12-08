import type { AgentProfile } from '@tarry/shared';

/** The agent's picture is always one of the dog presets: an image uploaded earlier (`image_url`) is never shown. */
export function presetOnlyAgent<T extends Pick<AgentProfile, 'image_url' | 'preset_id'>>(agent: T): T {
  return { ...agent, image_url: null, preset_id: agent.preset_id ?? 'dog-01' };
}
