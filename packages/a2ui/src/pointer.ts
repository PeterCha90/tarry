/** JSON-pointer-like path helpers (RFC 6901 escapes `~0`, `~1`) for the surface data model. */
import { isBinding } from './dyn.js';

function tokens(path: string): string[] {
  if (path === '' || path === '/') return [];
  return path
    .replace(/^\//, '')
    .split('/')
    .map((t) => t.replace(/~1/g, '/').replace(/~0/g, '~'));
}

function isContainer(v: unknown): v is Record<string, unknown> | unknown[] {
  return typeof v === 'object' && v !== null;
}

function getChild(node: unknown, key: string): unknown {
  if (Array.isArray(node)) {
    return /^\d+$/.test(key) ? node[Number(key)] : undefined;
  }
  if (isContainer(node) && Object.prototype.hasOwnProperty.call(node, key)) {
    return (node as Record<string, unknown>)[key];
  }
  return undefined;
}

/**
 * Read a value. Absolute paths ("/a/b") read from `root`; relative paths ("name",
 * "./name") read from `scope` (the current List item). Missing => undefined.
 */
export function resolvePointer(root: unknown, path: string, scope?: unknown): unknown {
  let base = root;
  let p = path;
  if (!path.startsWith('/')) {
    if (scope === undefined) return undefined;
    base = scope;
    p = path.startsWith('./') ? path.slice(1) : `/${path}`;
  }
  let cur = base;
  for (const t of tokens(p)) {
    cur = getChild(cur, t);
    if (cur === undefined) return undefined;
  }
  return cur;
}

/** Resolve a Dyn value (literal or `{path}`). */
export function resolveDyn<T = unknown>(value: unknown, dataModel: unknown, scope?: unknown): T | undefined {
  return (isBinding(value) ? resolvePointer(dataModel, value.path, scope) : value) as T | undefined;
}

/**
 * Immutable set. `value === undefined` removes the key (A2UI: omitted value removes).
 * Path "" or "/" replaces the whole model. Structural sharing; never mutates input.
 */
export function setPointer(root: unknown, path: string, value: unknown): unknown {
  const ts = tokens(path);
  if (ts.length === 0) return value;
  return setIn(root, ts, 0, value);
}

function setIn(node: unknown, ts: string[], i: number, value: unknown): unknown {
  const key = ts[i] as string;
  const last = i === ts.length - 1;
  if (Array.isArray(node) && /^\d+$/.test(key)) {
    const idx = Number(key);
    const copy = node.slice();
    if (last) {
      if (value === undefined) copy.splice(idx, 1);
      else copy[idx] = value;
    } else {
      copy[idx] = setIn(copy[idx], ts, i + 1, value);
    }
    return copy;
  }
  const obj: Record<string, unknown> =
    isContainer(node) && !Array.isArray(node) ? { ...(node as Record<string, unknown>) } : {};
  if (last) {
    if (value === undefined) delete obj[key];
    else obj[key] = value;
  } else {
    obj[key] = setIn(obj[key], ts, i + 1, value);
  }
  return obj;
}
