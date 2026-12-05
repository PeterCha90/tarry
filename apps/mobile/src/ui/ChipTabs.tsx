import { ScrollView } from 'react-native';
import { useTheme } from '@/theme';
import { Chip, type IconName } from './primitives';

export interface ChipTab {
  key: string;
  label: string;
  icon?: IconName;
}

/** Horizontally scrolling category tabs (Todo, Bookmark). */
export function ChipTabs({ tabs, active, onChange, trailing, testID }: { tabs: ChipTab[]; active: string; onChange: (key: string) => void; trailing?: React.ReactNode; testID?: string }) {
  const t = useTheme();
  return (
    <ScrollView
      testID={testID}
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: t.spacing.lg, gap: t.spacing.sm, alignItems: 'center' }}
      style={{ flexGrow: 0 }}
      accessibilityRole="tablist"
    >
      {tabs.map((tab) => (
        <Chip key={tab.key} label={tab.label} icon={tab.icon} selected={tab.key === active} onPress={() => onChange(tab.key)} testID={`tab-${tab.key}`} />
      ))}
      {trailing}
    </ScrollView>
  );
}
