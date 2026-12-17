/** Stands for "no category" wherever a set of category ids is kept. */
export const UNCATEGORIZED = 'none';

export interface CategoryNode {
  /** Full path, unique in the tree ("개발 > React"). */
  path: string;
  name: string;
  /** Ids of this category and of everything below it. */
  ids: string[];
  /** Bookmarks in this category and below it. */
  count: number;
  children: CategoryNode[];
}

/** Category names are paths ("개발 > React"): the parts between ">" become the levels of the tree. */
export function buildCategoryTree(categories: readonly { id: string; name: string }[], counts: ReadonlyMap<string, number>): CategoryNode[] {
  const roots: CategoryNode[] = [];
  for (const c of categories) {
    const parts = c.name.split('>').map((p) => p.trim()).filter(Boolean);
    let level = roots;
    let path = '';
    for (const name of parts.length > 0 ? parts : [c.name]) {
      path = path ? `${path} > ${name}` : name;
      let node = level.find((n) => n.name === name);
      if (!node) level.push((node = { path, name, ids: [], count: 0, children: [] }));
      node.ids.push(c.id);
      node.count += counts.get(c.id) ?? 0;
      level = node.children;
    }
  }
  return roots;
}

export function checkState(checked: ReadonlySet<string>, node: Pick<CategoryNode, 'ids'>): 'on' | 'some' | 'off' {
  const on = node.ids.filter((id) => checked.has(id)).length;
  return on === 0 ? 'off' : on === node.ids.length ? 'on' : 'some';
}

/** Ticks the whole branch, or clears it when all of it was ticked. */
export function toggleNode(checked: ReadonlySet<string>, node: Pick<CategoryNode, 'ids'>): Set<string> {
  const next = new Set(checked);
  const clear = checkState(checked, node) === 'on';
  for (const id of node.ids) {
    if (clear) next.delete(id);
    else next.add(id);
  }
  return next;
}
