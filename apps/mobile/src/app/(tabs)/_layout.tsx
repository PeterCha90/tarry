import { useEffect } from 'react';
import { Tabs, router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useDevices } from '@/data/hooks';
import { useTheme } from '@/theme';
import { haptic } from '@/native/haptics';
import { useAppState } from '@/state/app';

type IconName = React.ComponentProps<typeof Ionicons>['name'];

const TABS: { name: string; title: string; icon: IconName; iconFocused: IconName }[] = [
  { name: 'index', title: '채팅', icon: 'chatbubble-ellipses-outline', iconFocused: 'chatbubble-ellipses' },
  { name: 'todo', title: 'Todo', icon: 'checkmark-circle-outline', iconFocused: 'checkmark-circle' },
  { name: 'bookmark', title: 'Bookmark', icon: 'bookmark-outline', iconFocused: 'bookmark' },
  { name: 'calendar', title: 'Calendar', icon: 'calendar-outline', iconFocused: 'calendar' },
  { name: 'settings', title: '설정', icon: 'settings-outline', iconFocused: 'settings' },
];

export const unstable_settings = { anchor: 'index' };

export default function TabsLayout() {
  const t = useTheme();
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
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        sceneStyle: { backgroundColor: t.colors.bg },
      }}
    >
      {TABS.map((tab) => (
        <Tabs.Screen
          key={tab.name}
          name={tab.name}
          options={{
            title: tab.title,
            tabBarButtonTestID: `tab-${tab.name}`,
            tabBarIcon: ({ color, focused, size }) => <Ionicons name={focused ? tab.iconFocused : tab.icon} size={size} color={color as string} accessible={false} accessibilityElementsHidden importantForAccessibility="no" />,
          }}
        />
      ))}
    </Tabs>
  );
}
