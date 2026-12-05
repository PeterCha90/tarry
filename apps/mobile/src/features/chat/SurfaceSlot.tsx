import { View } from 'react-native';
import { useTheme } from '@/theme';
import { AppText, Icon } from '@/ui/primitives';

/**
 * Seam for generative UI (A2UI). Phase 2 replaces this placeholder with the renderer from
 * `@tarry/a2ui-native` (`<A2uiSurface surfaceId=... />`), fed by `ui_surfaces` rows / AG-UI events.
 */
export function SurfaceSlot({ surfaceIds }: { surfaceIds: string[] }) {
  const t = useTheme();
  return (
    <View
      testID="surface-slot"
      style={{ marginTop: 6, flexDirection: 'row', alignItems: 'center', gap: 6, padding: 10, borderRadius: t.radius.md, backgroundColor: t.colors.surfaceSunken }}
    >
      <Icon name="albums-outline" size={16} color={t.colors.textMuted} />
      <AppText variant="caption" tone="muted">
        카드 {surfaceIds.length}개 (곧 지원돼요)
      </AppText>
    </View>
  );
}
