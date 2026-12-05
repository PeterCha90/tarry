/** Minimal immutable RFC 6902 JSON Patch (add / replace / remove / move / copy / test) for STATE_DELTA etc. */

export interface PatchOp {
  op: 'add' | 'replace' | 'remove' | 'move' | 'copy' | 'test';
  path: string;
  value?: unknown;
  from?: string;
}

const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));

function parsePointer(p: string): string[] {
  if (p === '') return [];
  if (!p.startsWith('/')) throw new Error(`invalid JSON pointer "${p}"`);
  return p
    .slice(1)
    .split('/')
    .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
}

function getAt(doc: unknown, tokens: string[]): unknown {
  let cur: unknown = doc;
  for (const t of tokens) {
    if (Array.isArray(cur)) cur = cur[Number(t)];
    else if (cur && typeof cur === 'object') cur = (cur as Record<string, unknown>)[t];
    else throw new Error('path not found');
  }
  return cur;
}

function setAt(doc: unknown, tokens: string[], value: unknown, mode: 'add' | 'replace' | 'remove'): unknown {
  if (tokens.length === 0) {
    if (mode === 'remove') return undefined;
    return value;
  }
  const [head, ...rest] = tokens as [string, ...string[]];
  if (Array.isArray(doc)) {
    const arr = [...doc];
    const idx = head === '-' ? arr.length : Number(head);
    if (!Number.isInteger(idx) || idx < 0 || idx > arr.length) throw new Error(`bad array index "${head}"`);
    if (rest.length > 0) {
      arr[idx] = setAt(arr[idx], rest, value, mode);
    } else if (mode === 'add') arr.splice(idx, 0, value);
    else if (mode === 'replace') arr[idx] = value;
    else arr.splice(idx, 1);
    return arr;
  }
  if (doc && typeof doc === 'object') {
    const obj = { ...(doc as Record<string, unknown>) };
    if (rest.length > 0) {
      if (!(head in obj)) throw new Error(`path not found at "${head}"`);
      obj[head] = setAt(obj[head], rest, value, mode);
    } else if (mode === 'remove') delete obj[head];
    else obj[head] = value;
    return obj;
  }
  throw new Error('path not found');
}

/** Applies the operations; throws on an invalid patch (callers keep the old document). */
export function applyPatch<T>(doc: T, ops: readonly PatchOp[]): T {
  let cur: unknown = clone(doc);
  for (const op of ops) {
    const tokens = parsePointer(op.path);
    switch (op.op) {
      case 'add':
        cur = setAt(cur, tokens, clone(op.value), 'add');
        break;
      case 'replace':
        cur = setAt(cur, tokens, clone(op.value), 'replace');
        break;
      case 'remove':
        cur = setAt(cur, tokens, undefined, 'remove');
        break;
      case 'move': {
        const from = parsePointer(op.from ?? '');
        const v = getAt(cur, from);
        cur = setAt(cur, from, undefined, 'remove');
        cur = setAt(cur, tokens, v, 'add');
        break;
      }
      case 'copy':
        cur = setAt(cur, tokens, clone(getAt(cur, parsePointer(op.from ?? ''))), 'add');
        break;
      case 'test':
        if (JSON.stringify(getAt(cur, tokens)) !== JSON.stringify(op.value)) throw new Error('test failed');
        break;
    }
  }
  return cur as T;
}
