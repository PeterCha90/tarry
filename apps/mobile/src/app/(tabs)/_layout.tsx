import { type ReactNode } from 'react';
import { Tabs, useIsFocused } from 'expo-router';
import { BottomTabBar, type BottomTabBarProps } from 'expo-router/js-tabs';
import { useTr } from '@/i18n';
import { useCoreStatus } from '@/data/hooks';
import { useTheme } from '@/theme';
import { haptic } from '@/native/haptics';
import { TabIcon, type TabIconName } from '@/ui/TabIcon';
import { usePetPrefs } from '@/features/pet/petPrefs';
import { PetScene } from '@/features/pet/PetScene';

interface Tab {
  name: string;
  title: 'tabs.chat' | 'tabs.todo' | 'tabs.bookmark' | 'tabs.calendar' | 'tabs.archive' | 'tabs.settings';
  icon: TabIconName;
}

const TABS: Tab[] = [
  { name: 'index', title: 'tabs.chat', icon: 'chat' },
  { name: 'todo', title: 'tabs.todo', icon: 'todo' },
  { name: 'bookmark', title: 'tabs.bookmark', icon: 'bookmark' },
  { name: 'calendar', title: 'tabs.calendar', icon: 'calendar' },
  { name: 'archive', title: 'tabs.archive', icon: 'archive' },
  { name: 'settings', title: 'tabs.settings', icon: 'settings' },
];

/**
 * AI off: the route is hidden, which the router also takes as "leave it" (`/` goes to Todo). Not known yet: only the
 * button goes, so a cold start on `/` waits on the chat route instead of being moved off it.
 */
function chatTabOptions(ai: boolean | null) {
  if (ai === false) return { href: null };
  if (ai === null) return { tabBarButton: () => null, tabBarItemStyle: { display: 'none' as const } };
  return {};
}

// `focused` is false while another screen is over the tabs
function tabBarWithPet(props: BottomTabBarProps, shown: boolean, focused: boolean) {
  let walk = null;
  if (shown) {
    // on first use: with the switch off, three.js is never loaded
    const { PetWalkStrip } = require('@/features/pet/PetWalkStrip') as typeof import('@/features/pet/PetWalkStrip');
    walk = <PetWalkStrip tab={props.state.routes[props.state.index]!.name} focused={focused} />;
  }
  return (
    <>
      {walk}
      <BottomTabBar {...props} />
    </>
  );
}

// by the screen's own route, not by which tab is in front
const petScreenLayout = ({ route, children }: { route: { name: string }; children: ReactNode }) => <PetScene tab={route.name}>{children}</PetScene>;

export default function TabsLayout() {
  const focused = useIsFocused();
  const { shown } = usePetPrefs();
  const t = useTheme();
  const tr = useTr();
  const ai = useCoreStatus().aiEnabled;

  return (
    <Tabs
      tabBar={(props) => tabBarWithPet(props, shown, focused)}
      screenLayout={petScreenLayout}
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
            ...(tab.name === 'index' ? chatTabOptions(ai) : {}),
          }}
        />
      ))}
    </Tabs>
  );
}
