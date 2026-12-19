import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { useToast } from '../components/ui';
import { useModels } from '../data/hooks';

/**
 * Tells the user once per notice that a saved model stopped working, wherever they are in the app.
 * The settings screen pins the same warning, but nobody is looking there when a background job falls back.
 * Renders nothing.
 */
export function ModelNotices() {
  const { t } = useTranslation();
  const toast = useToast();
  const { unavailable } = useModels();
  // Remembered for the whole session so a store refresh that re-sends the same notice stays quiet.
  const told = useRef(new Set<string>());

  useEffect(() => {
    for (const n of unavailable) {
      const key = JSON.stringify([n.engine, n.model, n.slot]);
      if (told.current.has(key)) continue;
      told.current.add(key);
      toast.show(t('settings.engine.unavailableToast', { model: n.model, slot: t(`settings.engine.slots.${n.slot}`) }), 'danger');
    }
  }, [unavailable, toast, t]);

  return null;
}
