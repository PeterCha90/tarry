import { createContext, useCallback, useContext, useMemo } from 'react';
import { View } from 'react-native';
import type { SurfaceStore } from '@tarry/a2ui';
import { A2uiSurface } from '@tarry/a2ui-native';
import { sealJson } from '@tarry/relay/client';
import { useTr } from '@/i18n';
import { useLanguage } from '@/i18n/language';
import { useClientRuntime } from '@/data/provider';
import { useTheme } from '@/theme';
import { AppText, Icon } from '@/ui/primitives';
import { useToast } from '@/ui/Toast';
import { haptic } from '@/native/haptics';
import { pickDocument } from '@/native/filePicker';

/** Conversation the surfaces of this chat belong to (agent actions become jobs of it). */
export const ConversationIdContext = createContext<string | null>(null);

/**
 * Generative UI (A2UI): renders the surfaces of one message with `@tarry/a2ui-native`. Local actions (todo toggle,
 * event create...) run in the app; agent actions (ConfirmAction approve / reject, buttons) become signed jobs.
 */
export function SurfaceSlot({ surfaceIds, store, fallbackText }: { surfaceIds: string[]; store?: SurfaceStore | null; fallbackText?: string }) {
  const t = useTheme();
  const tr = useTr();
  const { language } = useLanguage();
  const toast = useToast();
  const runtime = useClientRuntime();
  const conversationId = useContext(ConversationIdContext);
  const host = runtime?.host;

  const onAction = useCallback(
    async (action: Parameters<NonNullable<Parameters<typeof A2uiSurface>[0]['onAction']>>[0], ctx: Parameters<NonNullable<Parameters<typeof A2uiSurface>[0]['onAction']>>[1]) => {
      if (!host) return;
      const res = await host.dispatch(action, ctx, conversationId);
      if (res.ok) {
        if (res.message) toast.show({ message: res.message, tone: 'success' });
        haptic.light();
      } else {
        haptic.error();
        toast.show({ message: res.error, tone: 'danger' });
        throw new Error(res.error); // lets the card show its retry state
      }
    },
    [host, conversationId, toast],
  );

  const pickFile = useCallback(async () => {
    const res = await pickDocument();
    if (!res.ok || !res.value) return null;
    return { uri: res.value.uri, name: res.value.name, ...(res.value.size ? { size: res.value.size } : {}), ...(res.value.mimeType ? { mimeType: res.value.mimeType } : {}) };
  }, []);

  // Identity / CAPTCHA cards seal what the user typed with the account file key before it leaves the phone.
  const fileKey = runtime?.fileKey ?? null;
  const sealSecret = useMemo(() => (fileKey ? async (value: unknown) => sealJson(await fileKey(), value) : undefined), [fileKey]);

  if (!store || !host) {
    return (
      <View
        testID="surface-slot"
        style={{ marginTop: 6, flexDirection: 'row', alignItems: 'center', gap: 6, padding: 10, borderRadius: t.radius.md, backgroundColor: t.colors.surfaceSunken }}
      >
        <Icon name="albums-outline" size={16} color={t.colors.textMuted} />
        <AppText variant="caption" tone="muted">
          {tr('chat.cards', { count: surfaceIds.length })}
        </AppText>
      </View>
    );
  }

  return (
    <View testID="surface-slot" style={{ marginTop: 6, gap: 8, alignSelf: 'stretch' }}>
      {surfaceIds.map((id) => (
        <A2uiSurface key={id} store={store} surfaceId={id} dataProvider={host.dataProvider} onAction={onAction} pickFile={pickFile} {...(sealSecret ? { sealSecret } : {})} language={language} {...(fallbackText ? { fallbackText } : {})} />
      ))}
    </View>
  );
}
