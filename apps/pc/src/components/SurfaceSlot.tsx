import { createContext, useContext, type ComponentType, type ReactNode } from 'react';
import { Icon } from './Icon';

export interface SurfaceRendererProps {
  surfaceId: string;
  messageId: string;
}

/** Shown until phase 2 provides the real `@tarry/a2ui-react` renderer. */
function PlaceholderSurface({ surfaceId }: SurfaceRendererProps) {
  return (
    <div className="surface-placeholder" data-testid="a2ui-surface-slot">
      <Icon name="sparkle" size={16} />
      <div>
        <strong>A2UI 화면 자리</strong>
        <span className="muted small"> surface: {surfaceId}</span>
      </div>
    </div>
  );
}

const Ctx = createContext<ComponentType<SurfaceRendererProps>>(PlaceholderSurface);

/** Phase 2: `<SurfaceRendererProvider renderer={A2uiSurface}>` wraps the app. */
export function SurfaceRendererProvider({ renderer, children }: { renderer: ComponentType<SurfaceRendererProps>; children: ReactNode }) {
  return <Ctx.Provider value={renderer}>{children}</Ctx.Provider>;
}

/** Slot used by chat bubbles for every id in `message.surface_ids`. */
export function A2uiSurfaceSlot(props: SurfaceRendererProps) {
  const Renderer = useContext(Ctx);
  return <Renderer {...props} />;
}
