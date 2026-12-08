import { View } from 'react-native';
import type { AgentCatalog } from '@tarry/shared';
import { useTr } from '@/i18n';
import { useTheme } from '@/theme';
import { AppText, Badge, Card, ListRow, SectionTitle, Separator } from '@/ui/primitives';

/** Settings > "스킬 & MCP": what the PC runtime reports, read-only. Changes happen on the PC or by asking Tarry. */
export function SkillsList({ catalog }: { catalog: AgentCatalog | null }) {
  const t = useTheme();
  const tr = useTr();
  const rows = catalog
    ? [
        ...catalog.skills.map((s) => ({ id: `skill-row-${s.name}`, icon: 'sparkles-outline' as const, title: s.name, subtitle: s.description, enabled: s.enabled })),
        ...catalog.mcp.map((m) => ({ id: `skill-row-mcp-${m.name}`, icon: 'extension-puzzle-outline' as const, title: m.name, subtitle: m.type.toUpperCase(), enabled: m.enabled })),
      ]
    : [];
  return (
    <>
      <SectionTitle>{tr('settings.skillsMcp')}</SectionTitle>
      <AppText variant="caption" tone="muted" style={{ marginLeft: t.spacing.xs, marginBottom: t.spacing.sm }}>
        {tr('settings.skillsMcpNote')}
      </AppText>
      {rows.length === 0 ? (
        <AppText variant="caption" tone="muted" testID="skills-empty" style={{ marginLeft: t.spacing.xs }}>
          {tr('settings.skillsMcpEmpty')}
        </AppText>
      ) : (
        <Card padded={false}>
          {rows.map((r, i) => (
            <View key={r.id} testID={r.id} accessible accessibilityRole="summary" accessibilityLabel={`${r.title}, ${r.subtitle}, ${r.enabled ? tr('settings.skillOn') : tr('settings.skillOff')}`}>
              {i > 0 ? <Separator /> : null}
              <ListRow icon={r.icon} title={r.title} subtitle={r.subtitle} right={<Badge text={r.enabled ? tr('settings.skillOn') : tr('settings.skillOff')} tone={r.enabled ? 'success' : 'neutral'} />} />
            </View>
          ))}
        </Card>
      )}
    </>
  );
}
