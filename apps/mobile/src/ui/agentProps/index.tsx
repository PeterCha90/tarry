import { StyleSheet } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut } from 'react-native-reanimated';
import type { ActivityKind } from '@/lib/agentActivity';
import { CodeProp } from './CodeProp';
import { ReadProp } from './ReadProp';
import { SearchProp } from './SearchProp';
import type { AgentPropProps } from './shared';
import { ThinkProp } from './ThinkProp';
import { WriteProp } from './WriteProp';

const PROPS: Record<ActivityKind, (p: AgentPropProps) => React.JSX.Element> = {
  think: ThinkProp,
  search: SearchProp,
  read: ReadProp,
  code: CodeProp,
  write: WriteProp,
};

/** Held props rise from the bottom edge; the magnifier and the thought bubble just fade in. */
const RISES: Record<ActivityKind, boolean> = { think: false, search: false, read: true, code: true, write: true };

/** The prop for what the agent is doing, drawn inside the avatar circle. Keyed by kind so a change crossfades. */
export function ActivityProp({ kind, ...rest }: AgentPropProps & { kind: ActivityKind }) {
  const Prop = PROPS[kind];
  return (
    <Animated.View
      key={kind}
      testID={`agent-prop-${kind}`}
      pointerEvents="none"
      entering={RISES[kind] ? FadeInDown.duration(220) : FadeIn.duration(200)}
      exiting={FadeOut.duration(140)}
      style={StyleSheet.absoluteFill}
    >
      <Prop {...rest} />
    </Animated.View>
  );
}
