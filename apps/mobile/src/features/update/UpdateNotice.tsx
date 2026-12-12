import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import { AppText, Button } from '@/ui/primitives';
import { Sheet } from '@/ui/Sheet';
import { useToast } from '@/ui/Toast';
import { appUpdate, openStore, updateToOffer, type AvailableUpdate, type UpdateChecker } from './appUpdate';

/**
 * Asks the store for a newer version once the launch screen is gone, and again when the app comes back to the
 * front (the checker itself limits how often). The first answer of a launch opens a sheet; a version found
 * later, while the user is in the middle of something, is only a toast: iOS cannot put a sheet over another
 * one, and a sheet in the middle of typing is rude. "Later" is remembered per version.
 */
export function UpdateNotice({ enabled, checker = appUpdate }: { enabled: boolean; checker?: UpdateChecker }) {
  const t = useTheme();
  const tr = useTr();
  const toast = useToast();
  const [offer, setOffer] = useState<AvailableUpdate | null>(null);
  const firstCheck = useRef(true);
  const told = useRef<string | null>(null);

  const goToStore = useCallback(
    async (update: AvailableUpdate) => {
      if (!(await openStore(update))) toast.show({ message: tr('update.storeFailed'), tone: 'warning' });
    },
    [toast, tr],
  );

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const ask = async () => {
      const update = updateToOffer(await checker.check());
      const atLaunch = firstCheck.current;
      firstCheck.current = false;
      if (!alive || !update || told.current === update.version) return;
      told.current = update.version;
      if (atLaunch) setOffer(update);
      else toast.show({ message: tr('update.toast', { version: update.version }), actionLabel: tr('update.now'), onAction: () => void goToStore(update), durationMs: 8000 });
    };
    void ask();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void ask();
    });
    return () => {
      alive = false;
      sub.remove();
    };
  }, [enabled, checker, toast, tr, goToStore]);

  // closing the sheet any way (button, backdrop, back) means "later"
  const later = () => {
    if (offer) checker.skip(offer.version);
    setOffer(null);
  };
  const update = () => {
    const target = offer;
    setOffer(null);
    if (target) void goToStore(target);
  };

  // the texts stay while the sheet slides away
  const shown = useRef<AvailableUpdate | null>(null);
  if (offer) shown.current = offer;
  const view = offer ?? shown.current;

  return (
    <Sheet
      visible={offer !== null}
      onClose={later}
      title={tr('update.title')}
      testID="update-sheet"
      footer={
        <View style={{ gap: t.spacing.sm }}>
          <Button label={tr('update.now')} onPress={update} testID="update-now" />
          <Button label={tr('update.later')} variant="ghost" onPress={later} testID="update-later" />
        </View>
      }
    >
      {view ? (
        <View style={{ gap: t.spacing.md, paddingBottom: t.spacing.sm }}>
          <AppText variant="body">{tr('update.body', { version: view.version, current: checker.state.getSnapshot().current })}</AppText>
          {view.notes ? (
            <View style={{ gap: t.spacing.xs }}>
              <AppText variant="label" tone="muted">
                {tr('update.whatsNew')}
              </AppText>
              <AppText variant="body" testID="update-notes">
                {view.notes}
              </AppText>
            </View>
          ) : null}
        </View>
      ) : null}
    </Sheet>
  );
}
