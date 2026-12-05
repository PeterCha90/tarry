import type { TarryComponent } from './components.js';

/** Component ids a component points to (children, child, tabs[].child, template, tiles, submit, ref actions). */
export function childRefs(c: TarryComponent | Record<string, unknown>): string[] {
  const o = c as Record<string, unknown>;
  const out: string[] = [];
  const add = (v: unknown) => {
    if (typeof v === 'string') out.push(v);
  };
  if (Array.isArray(o.children)) o.children.forEach(add);
  if (Array.isArray(o.tiles)) o.tiles.forEach(add);
  add(o.child);
  add(o.template);
  add(o.submit);
  if (o.component === 'EmptyState' || o.component === 'Banner') add(o.action);
  if (Array.isArray(o.tabs)) for (const t of o.tabs) add((t as { child?: unknown })?.child);
  return out;
}
