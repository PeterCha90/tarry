import { Component, memo, useContext, type ComponentType, type ReactNode } from 'react';
import { Text } from 'react-native';
import { isComponentName, type ComponentName } from '@tarry/a2ui';
import { ComponentsContext } from './context.js';
import { registry } from './registry.js';
import { textStyle, themedStyles } from './theme.js';
import type { NodeProps } from './types.js';

/** Guard against reference cycles that slipped past validation. */
export const MAX_DEPTH = 24;

const useStyles = themedStyles((t) => ({
  fallback: { ...textStyle(t, 'caption', { color: t.colors.textMuted }) },
}));

function FallbackText({ message }: { message: string }) {
  const { s } = useStyles();
  return <Text style={s.fallback}>{message}</Text>;
}

interface BoundaryProps {
  id: string;
  name: string;
  children: ReactNode;
}
/** A broken component must not take the whole chat row down: it degrades to one line of text. */
class NodeBoundary extends Component<BoundaryProps, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override componentDidCatch(error: unknown): void {
    // Reported to the console only; hosts that need telemetry can wrap A2uiSurface.
    if (typeof console !== 'undefined') console.warn(`[a2ui-native] ${this.props.name}#${this.props.id} failed to render`, error);
  }
  override render(): ReactNode {
    if (this.state.failed) return <FallbackText message={`${this.props.name}을(를) 표시할 수 없어요`} />;
    return this.props.children;
  }
}

/**
 * Renders the component with id `id` of the current surface. Memoized on (id, depth):
 * it only re-renders when the component definition changes (ComponentsContext) or when
 * the component itself reads the data model.
 */
export const RenderNode = memo(function RenderNode({ id, depth }: { id: string; depth: number }) {
  const components = useContext(ComponentsContext);
  const c = components[id];
  // Components may still be streaming in: render nothing until they exist.
  if (!c) return null;
  if (depth > MAX_DEPTH) return <FallbackText message="화면이 너무 깊게 중첩되어 있어요" />;
  const name = c.component as string;
  if (!isComponentName(name)) return <FallbackText message={`지원하지 않는 구성요소예요 (${name})`} />;
  const Impl = registry[name] as ComponentType<NodeProps<ComponentName>> | undefined;
  if (!Impl) return <FallbackText message={`지원하지 않는 구성요소예요 (${name})`} />;
  return (
    <NodeBoundary id={id} name={name}>
      <Impl c={c as never} depth={depth} />
    </NodeBoundary>
  );
});

/** Render a list of child ids. */
export function RenderChildren({ ids, depth }: { ids: readonly string[]; depth: number }) {
  return (
    <>
      {ids.map((id) => (
        <RenderNode key={id} id={id} depth={depth + 1} />
      ))}
    </>
  );
}

export function RenderChild({ id, depth }: { id: string | undefined; depth: number }) {
  return id ? <RenderNode id={id} depth={depth + 1} /> : null;
}

