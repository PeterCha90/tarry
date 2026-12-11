import { useEffect } from 'react';
import { Tabs, router } from 'expo-router';
import { useTr } from '@/i18n';
import { useDevices } from '@/data/hooks';
import { useTheme } from '@/theme';
import { haptic } from '@/native/haptics';
import { useAppState } from '@/state/app';
import { TabIcon, type TabIconName } from '@/ui/TabIcon';

const TABS: { name: string; title: 'tabs.chat' | 'tabs.todo' | 'tabs.bookmark' | 'tabs.calendar' | 'tabs.settings'; icon: TabIconName }[] = [
  { name: 'index', title: 'tabs.chat', icon: 'chat' },
  { name: 'todo', title: 'tabs.todo', icon: 'todo' },
  { name: 'bookmark', title: 'tabs.bookmark', icon: 'bookmark' },
  { name: 'calendar', title: 'tabs.calendar', icon: 'calendar' },
  { name: 'settings', title: 'tabs.settings', icon: 'settings' },
];

export const unstable_settings = { anchor: 'index' };

export default function TabsLayout() {
  const t = useTheme();
  const tr = useTr();
  const { paired, loading } = useDevices();
  const { pairingSkipped } = useAppState();
  const needsPairing = !loading && !paired && !pairingSkipped;

  // First run after sign-in: guide the user to pair with the Core PC.
  useEffect(() => {
    if (needsPairing) router.push('/pair');
  }, [needsPairing]);

  return (
    <Tabs
      screenListeners={{ tabPress: () => haptic.tap() }}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: t.colors.primary,
        tabBarInactiveTintColor: t.colors.textMuted,
        tabBarStyle: { backgroundColor: t.colors.surface, borderTopColor: t.colors.border },
        // icons only, the same drawings as the PC app's side menu; each tab's name is still read out (see below)
        tabBarShowLabel: false,
        sceneStyle: { backgroundColor: t.colors.bg },
      }}
    >
      {TABS.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: tr(tab.title),
            tabBarAccessibilityLabel: tr(tab.title),
            tabBarButtonTestID: `tab-${tab.name}`,
            tabBarIcon: ({ color }) => <TabIcon name={tab.icon} color={color as string} />,
          }}
        />
      ))}
    </Tabs>
  );
}
