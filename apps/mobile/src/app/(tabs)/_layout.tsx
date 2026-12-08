import { useEffect } from 'react';
import { Tabs, router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTr } from '@/i18n';
import { useDevices } from '@/data/hooks';
import { useTheme } from '@/theme';
import { sans } from '@/theme/fonts';
import { haptic } from '@/native/haptics';
import { useAppState } from '@/state/app';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const TABS: { name: string; title: 'tabs.chat' | 'tabs.todo' | 'tabs.bookmark' | 'tabs.calendar' | 'tabs.settings'; icon: IconName; iconFocused: IconName }[] = [
  { name: 'index', title: 'tabs.chat', icon: 'chatbubble-ellipses-outline', iconFocused: 'chatbubble-ellipses' },
  { name: 'todo', title: 'tabs.todo', icon: 'checkmark-circle-outline', iconFocused: 'checkmark-circle' },
  { name: 'bookmark', title: 'tabs.bookmark', icon: 'bookmark-outline', iconFocused: 'bookmark' },
  { name: 'calendar', title: 'tabs.calendar', icon: 'calendar-outline', iconFocused: 'calendar' },
  { name: 'settings', title: 'tabs.settings', icon: 'settings-outline', iconFocused: 'settings' },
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
        tabBarLabelStyle: { fontSize: 11, fontFamily: sans.semibold },
        sceneStyle: { backgroundColor: t.colors.bg },
      }}
    >
      {TABS.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: tr(tab.title),
            tabBarButtonTestID: `tab-${tab.name}`,
            tabBarIcon: ({ color, focused, size }) => <Ionicons name={focused ? tab.iconFocused : tab.icon} size={size} color={color as string} accessible={false} accessibilityElementsHidden importantForAccessibility="no" />,
          }}
        />
      ))}
    </Tabs>
  );
}
