import { A2uiSurface } from '@tarry/a2ui-react';
import '@tarry/a2ui-react/styles.css';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { useLive } from '../data/live/LiveContext';
import { useTheme } from '../theme/ThemeProvider';
import { useToast } from './ui';
import type { SurfaceRendererProps } from './SurfaceSlot';

/**
 * One A2UI surface of a chat message, rendered with `@tarry/a2ui-react`.
 * Local actions (todo toggle, event create, open link/screen ...) run in the app, also offline (GUI-10);
 * agent actions (buttons, ConfirmAction approve / reject) become signed jobs the Core runtime picks up.
 */
export function LiveSurface({ surfaceId, store, conversationId }: SurfaceRendererProps) {
  const live = useLive();
  const toast = useToast();
  const { theme } = useTheme();
  const { i18n } = useTranslation();

  const onAction = useCallback(
    (action: Parameters<NonNullable<Parameters<typeof A2uiSurface>[0]['onAction']>>[0], event: { surfaceId: string }) => {
      if (!live || !store) return;
      const dataModel = store.getSnapshot().surfaces[event.surfaceId]?.dataModel;
      void live.bridge.sdkProvider
        .dispatchAction({ action, surfaceId: event.surfaceId, dataModel, conversationId: conversationId ?? null })
        .then((res) => {
          if (!res.ok) toast.show(res.error, 'danger');
          else if (res.target === 'local' && res.message) toast.show(res.message);
        });
    },
    [live, store, conversationId, toast],
  );

  if (!live || !store) return null;
  return <A2uiSurface store={store} surfaceId={surfaceId} provider={live.bridge.provider} onAction={onAction} sealSecret={live.handle.sealSecret} theme={theme} language={i18n.language === 'en' ? 'en' : 'ko'} className="chat-surface" />;
}
