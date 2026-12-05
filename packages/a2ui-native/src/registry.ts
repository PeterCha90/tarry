import type { ComponentType } from 'react';
import type { ComponentName } from '@tarry/a2ui';
import type { NodeProps } from './types.js';

export type Registry = { [N in ComponentName]: ComponentType<NodeProps<N>> };

/**
 * Component name -> implementation. Filled by `components/register.ts` (kept separate so the
 * component files can import `RenderNode` without a circular import).
 */
export const registry: Partial<Registry> = {};

export function registerComponents(map: Registry): void {
  Object.assign(registry, map);
}
