import { View } from 'react-native';
import type { Engine } from '@tarry/shared';
import { useTr } from '@/i18n';
import { useCoreStatus } from '@/data/hooks';
import { ALL_ENGINES, ENGINE_LABELS, engineDescription } from '@/lib/engines';
import { useTheme } from '@/theme';
import { AppText, Badge, Banner, Icon, PressableScale } from '@/ui/primitives';
import { Sheet } from '@/ui/Sheet';
import { haptic } from '@/native/haptics';

/** CHAT-2: choose which AI tool on the Core PC answers. Only detected engines are selectable (CHAT-3). */
export function EngineSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const t = useTheme();
  const tr = useTr();
  const core = useCoreStatus();

  const choose = async (engine: Engine) => {
    haptic.tap();
    await core.selectEngine(engine);
    onClose();
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={tr('chat.engineSheetTitle')} testID="engine-sheet">
      <View style={{ gap: t.spacing.sm, paddingBottom: t.spacing.md }}>
        {!core.hasCore ? <Banner tone="warning" icon="alert-circle" text={tr('chat.noCore')} /> : null}
        {core.hasCore && !core.online ? <Banner tone="warning" icon="cloud-offline-outline" text={tr('chat.coreOfflineEngines')} /> : null}
        {ALL_ENGINES.map((engine) => {
          const available = core.availableEngines.includes(engine);
          const selected = core.engine === engine;
          return (
            <PressableScale
              key={engine}
              testID={`engine-${engine}`}
              accessibilityRole="radio"
              accessibilityState={{ selected, disabled: !available }}
              disabled={!available}
              onPress={() => choose(engine)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                padding: 14,
                borderRadius: t.radius.lg,
                borderWidth: selected ? 2 : 1,
                borderColor: selected ? t.colors.primary : t.colors.border,
                backgroundColor: selected ? t.colors.primarySubtle : t.colors.surface,
                opacity: available ? 1 : 0.5,
              }}
            >
              <Icon name={engine === 'ollama' ? 'hardware-chip-outline' : 'terminal-outline'} size={22} color={selected ? t.colors.primary : t.colors.textMuted} />
              <View style={{ flex: 1 }}>
                <AppText weight="semibold">{ENGINE_LABELS[engine]}</AppText>
                <AppText variant="caption" tone="muted">
                  {available ? engineDescription(engine) : tr('chat.engineMissing')}
                </AppText>
              </View>
              {selected ? <Icon name="checkmark-circle" size={22} color={t.colors.primary} /> : !available ? <Badge text={tr('chat.engineMissingBadge')} /> : null}
            </PressableScale>
          );
        })}
      </View>
    </Sheet>
  );
}
