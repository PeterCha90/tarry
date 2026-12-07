import type { SurfaceStore } from '@tarry/a2ui';
import { createContext, useContext, type ComponentType, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from './Icon';

export interface SurfaceRendererProps {
  surfaceId: string;
  messageId: string;
  /** The message's A2UI surfaces (live or persisted). Absent on mock data. */
  store?: SurfaceStore | null;
  conversationId?: string | null;
}

/** Shown on mock data; the live app provides `@tarry/a2ui-react` through `SurfaceRendererProvider`. */
function PlaceholderSurface({ surfaceId }: SurfaceRendererProps) {
  const { t } = useTranslation();
  return (
    <div className="surface-placeholder" data-testid="a2ui-surface-slot">
      <Icon name="sparkle" size={16} />
      <div>
        <strong>{t('surface.placeholder')}</strong>
        <span className="muted small"> surface: {surfaceId}</span>
      </div>
    </div>
  );
}

const Ctx = createContext<ComponentType<SurfaceRendererProps>>(PlaceholderSurface);

/** `<SurfaceRendererProvider renderer={LiveSurface}>` wraps the live app. */
export function SurfaceRendererProvider({ renderer, children }: { renderer: ComponentType<SurfaceRendererProps>; children: ReactNode }) {
  return <Ctx.Provider value={renderer}>{children}</Ctx.Provider>;
}

/** Slot used by chat bubbles for every id in `message.surface_ids`. */
export function A2uiSurfaceSlot(props: SurfaceRendererProps) {
  const Renderer = useContext(Ctx);
  return <Renderer {...props} />;
}
