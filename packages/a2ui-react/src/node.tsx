import { Component, createElement, memo, useContext, type ErrorInfo, type ReactNode } from 'react';
import type { TarryComponent } from '@tarry/a2ui';
import { DepthContext, OwnerContext, useSurface } from './env.js';
import { useI18n } from './i18n.js';
import { renderers } from './registry.js';

/** Components nest at most this deep (guards against cyclic `ref`s from an unvalidated store). */
export const MAX_DEPTH = 24;

export function Fallback({ reason, name }: { reason: 'unknown' | 'missing' | 'error' | 'depth'; name?: string }) {
  const { tx } = useI18n();
  const text = {
    unknown: tx.fallbackUnknown,
    missing: tx.fallbackMissing,
    error: tx.fallbackError,
    depth: tx.fallbackDepth,
  }[reason];
  return (
    <span className="a2-fallback" role="note" data-a2-fallback={reason} {...(name ? { 'data-a2-component': name } : {})}>
      {text}
    </span>
  );
}

class NodeBoundary extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    // A bad component must not take down the whole chat message.
    console.error(`[a2ui-react] ${this.props.name} failed to render`, error, info.componentStack);
  }
  override render() {
    return this.state.failed ? <Fallback reason="error" name={this.props.name} /> : this.props.children;
  }
}

/**
 * Renders the component with `id` from the current surface. Unknown component names and missing ids
 * never render; they show a small fallback instead.
 */
export const Node = memo(function Node({ id }: { id: string }) {
  const surface = useSurface();
  const depth = useContext(DepthContext);
  const c = surface.components[id] as TarryComponent | undefined;
  if (!c) return <Fallback reason="missing" />;
  if (depth >= MAX_DEPTH) return <Fallback reason="depth" />;
  const name = (c as { component: string }).component;
  const Renderer = Object.prototype.hasOwnProperty.call(renderers, name)
    ? (renderers as Record<string, (p: { c: never }) => ReactNode>)[name]
    : undefined;
  if (!Renderer) return <Fallback reason="unknown" name={name} />;
  return (
    <DepthContext.Provider value={depth + 1}>
      <OwnerContext.Provider value={id}>
        <NodeBoundary name={name} key={`${id}:${name}`}>
          {createElement(Renderer as never, { c } as never)}
        </NodeBoundary>
      </OwnerContext.Provider>
    </DepthContext.Provider>
  );
});

/** Render a list of child ids. */
export function Children({ ids }: { ids: readonly string[] }) {
  return (
    <>
      {ids.map((id, i) => (
        <Node key={`${id}:${i}`} id={id} />
      ))}
    </>
  );
}
