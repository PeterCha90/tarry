import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAppState } from '@/state/app';
import { usePetFloor } from './petFloor';

/**
 * Around each tab's screen, with the dog on or off (the screen must not be put together anew when the switch is
 * turned). It leaves the dog its floor, and a screen reader stays out of the screen while the dog's menu or play
 * mode is over it.
 */
export function PetScene({ tab, children }: { tab: string; children: ReactNode }) {
  const { petCovers } = useAppState();
  const floor = usePetFloor(tab);
  return (
    // never flattened: the screen must not be put together anew when this changes
    <View
      testID="pet-scene"
      collapsable={false}
      style={[styles.fill, { paddingBottom: floor }]}
      accessibilityElementsHidden={petCovers}
      importantForAccessibility={petCovers ? 'no-hide-descendants' : 'auto'}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
