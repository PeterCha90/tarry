import { z } from 'zod';
import { ACTION_REQUIRED_CONTEXT, type ActionName } from './actions.js';
import {
  CHART_COMPONENTS,
  COMPONENT_NAMES,
  componentSchemas,
  isComponentName,
  type ComponentName,
  type TarryComponent,
} from './components.js';
import { FORBIDDEN_STYLE_KEYS, MAX_CHART_ROWS, ROOT_COMPONENT_ID } from './constants.js';
import { isBinding } from './dyn.js';
import { MESSAGE_KINDS, messageKind, messageSchemas, type A2uiMessage } from './messages.js';
import { resolvePointer, setPointer } from './pointer.js';
import { childRefs } from './refs.js';

export interface ValidationError {
  /** e.g. `messages[0].updateComponents.components[2].series[0].key` */
  path: string;
  message: string;
}
export type ValidationResult =
  | { ok: true; messages: A2uiMessage[] }
  | { ok: false; errors: ValidationError[] };

/** Read-only view of already existing surfaces (so updates to existing surfaces validate). */
export interface ExistingSurfaces {
  has(surfaceId: string): boolean;
  /** Components that already exist on the surface (id -> component). */
  components(surfaceId: string): Readonly<Record<string, unknown>>;
  dataModel(surfaceId: string): unknown;
}

export interface ValidateOptions {
  existing?: ExistingSurfaces;
}

const STYLE_KEYS = new Set<string>(FORBIDDEN_STYLE_KEYS);

function fmtPath(base: string, p: ReadonlyArray<PropertyKey>): string {
  let out = base;
  for (const seg of p) out += typeof seg === 'number' ? `[${seg}]` : `.${String(seg)}`;
  return out;
}

function issueErrors(base: string, issues: z.core.$ZodIssue[], prefix: ReadonlyArray<PropertyKey> = []): ValidationError[] {
  const out: ValidationError[] = [];
  for (const i of issues) {
    const path = [...prefix, ...i.path];
    if (i.code === 'unrecognized_keys') {
      for (const k of i.keys) {
        out.push({
          path: fmtPath(base, [...path, k]),
          message: STYLE_KEYS.has(k)
            ? `\`${k}\` is not allowed: agents never choose colors, sizes or styling. Use semantic props such as \`tone\` instead.`
            : `unknown property \`${k}\`; remove it (only props listed in the catalog are allowed).`,
        });
      }
    } else if (i.code === 'invalid_union') {
      // Prefer the union branch that got furthest (has a non-root type error), else a generic message.
      const deep = i.errors.filter((b) => b.some((x) => !(x.code === 'invalid_type' && x.path.length === 0)));
      if (deep.length === 1) out.push(...issueErrors(base, deep[0] as z.core.$ZodIssue[], path));
      else out.push({ path: fmtPath(base, path), message: 'has the wrong type or shape (literal value or a binding like {"path":"/x"} expected)' });
    } else {
      out.push({ path: fmtPath(base, path), message: humanMessage(i) });
    }
  }
  return out;
}

function humanMessage(i: z.core.$ZodIssue): string {
  const raw = i.message;
  if (i.code === 'invalid_value' && 'values' in i && Array.isArray(i.values)) {
    return `must be one of: ${i.values.map((v) => JSON.stringify(v)).join(', ')}`;
  }
  if (i.code === 'invalid_type' && raw.includes('received undefined')) return 'is required';
  return raw;
}

const SIMPLE_KEYS: ReadonlyArray<[ComponentName, string[]]> = [
  ['LineChart', ['x']],
  ['AreaChart', ['x']],
  ['BarChart', ['x']],
  ['ComboChart', ['x']],
  ['ScatterChart', ['x', 'y']],
  ['PieChart', ['label', 'value']],
  ['Histogram', ['value']],
  ['CalendarHeatmap', ['date', 'value']],
];

/** Row-key checks for chart components (helps the LLM fix wrong column names). */
function chartKeyErrors(comp: Record<string, unknown>, base: string, rows: unknown): ValidationError[] {
  const out: ValidationError[] = [];
  if (!Array.isArray(rows) || rows.length === 0) return out;
  const first = rows[0] as Record<string, unknown>;
  if (typeof first !== 'object' || first === null) return out;
  const cols = Object.keys(first);
  const need = (prop: string, k: unknown) => {
    if (typeof k === 'string' && !(k in first)) {
      out.push({
        path: `${base}.${prop}`,
        message: `\`${k}\` is not a column in data rows (columns: ${cols.join(', ') || 'none'})`,
      });
    }
  };
  const name = comp.component as ComponentName;
  for (const [n, props] of SIMPLE_KEYS) if (n === name) props.forEach((p) => need(p, comp[p]));
  if (name === 'ScatterChart') {
    if (comp.size) need('size', comp.size);
    if (comp.group) need('group', comp.group);
  }
  for (const listProp of ['series', 'bars', 'lines']) {
    const list = comp[listProp];
    if (Array.isArray(list)) {
      list.forEach((s, i) => {
        const k = (s as { key?: unknown })?.key;
        if (typeof k === 'string' && !(k in first)) {
          out.push({
            path: `${base}.${listProp}[${i}].key`,
            message: `\`${k}\` is not a column in data rows (columns: ${cols.join(', ')})`,
          });
        }
      });
    }
  }
  return out;
}

/** Surface under validation: components keyed by id, plus data model. */
interface Draft {
  created: boolean;
  components: Map<string, { comp: Record<string, unknown>; path: string }>;
  dataModel: unknown;
}

function actionErrors(comp: Record<string, unknown>, base: string): ValidationError[] {
  const a = comp.action as { event?: { name?: ActionName; context?: Record<string, unknown> } } | undefined;
  const name = a?.event?.name;
  if (!name) return [];
  const need = ACTION_REQUIRED_CONTEXT[name];
  if (!need) return [];
  const ctx = a?.event?.context ?? {};
  return need
    .filter((k) => !(k in ctx))
    .map((k) => ({
      path: `${base}.action.event.context`,
      message: `action \`${name}\` requires context key \`${k}\``,
    }));
}

/**
 * Validate a batch of A2UI messages against the Tarry catalog.
 * Errors carry a path + message precise enough to hand back to an LLM for a retry.
 * Messages in a batch are applied in order; a surface must be created (in this batch or
 * in `options.existing`) before it is updated; at the end every surface touched must have a
 * `root` component and all child refs must resolve and be acyclic.
 */
export function validateMessages(input: unknown, options: ValidateOptions = {}): ValidationResult {
  const errors: ValidationError[] = [];
  if (!Array.isArray(input)) {
    return {
      ok: false,
      errors: [{ path: 'messages', message: 'must be an array of A2UI messages (createSurface / updateComponents / updateDataModel / deleteSurface)' }],
    };
  }
  if (input.length === 0) {
    return { ok: false, errors: [{ path: 'messages', message: 'must contain at least one message' }] };
  }

  const drafts = new Map<string, Draft>();
  const deleted = new Set<string>();
  const touched = new Set<string>();
  const existing = options.existing;

  const draftFor = (sid: string): Draft | null => {
    const d = drafts.get(sid);
    if (d) return d;
    if (existing?.has(sid) && !deleted.has(sid)) {
      const comps = new Map<string, { comp: Record<string, unknown>; path: string }>();
      for (const [k, v] of Object.entries(existing.components(sid))) {
        comps.set(k, { comp: v as Record<string, unknown>, path: `(existing surface "${sid}").${k}` });
      }
      const nd: Draft = { created: true, components: comps, dataModel: existing.dataModel(sid) };
      drafts.set(sid, nd);
      return nd;
    }
    return null;
  };

  const out: A2uiMessage[] = [];

  input.forEach((raw, mi) => {
    const base = `messages[${mi}]`;
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      errors.push({ path: base, message: 'must be an object' });
      return;
    }
    const kind = messageKind(raw);
    if (!kind) {
      const present = MESSAGE_KINDS.filter((k) => k in raw);
      errors.push({
        path: base,
        message:
          present.length === 0
            ? `must contain exactly one of: ${MESSAGE_KINDS.join(', ')} (plus "version": "v0.9.1")`
            : `must contain exactly one message type, found: ${present.join(', ')}`,
      });
      return;
    }
    const parsed = messageSchemas[kind].safeParse(raw);
    if (!parsed.success) {
      errors.push(...issueErrors(base, parsed.error.issues));
      return;
    }
    const body = (parsed.data as Record<string, any>)[kind] as Record<string, any>;
    const sid = body.surfaceId as string;
    const errCount = errors.length;

    if (kind === 'createSurface') {
      if (drafts.has(sid) && !deleted.has(sid)) {
        errors.push({ path: `${base}.createSurface.surfaceId`, message: `surface "${sid}" already exists; use a new surfaceId or deleteSurface first` });
      } else if (existing?.has(sid) && !deleted.has(sid)) {
        errors.push({ path: `${base}.createSurface.surfaceId`, message: `surface "${sid}" already exists; use updateComponents to change it` });
      } else {
        drafts.set(sid, { created: true, components: new Map(), dataModel: undefined });
        deleted.delete(sid);
        touched.add(sid);
      }
    } else if (kind === 'deleteSurface') {
      const d = draftFor(sid);
      if (!d) errors.push({ path: `${base}.deleteSurface.surfaceId`, message: `unknown surface "${sid}"` });
      else {
        drafts.delete(sid);
        deleted.add(sid);
        touched.delete(sid);
      }
    } else if (kind === 'updateDataModel') {
      const d = draftFor(sid);
      if (!d) errors.push({ path: `${base}.updateDataModel.surfaceId`, message: `unknown surface "${sid}"; send createSurface first` });
      else {
        d.dataModel = setPointer(d.dataModel, body.path ?? '/', body.value);
        touched.add(sid);
      }
    } else {
      const d = draftFor(sid);
      if (!d) {
        errors.push({ path: `${base}.updateComponents.surfaceId`, message: `unknown surface "${sid}"; send createSurface first` });
      } else {
        touched.add(sid);
        (body.components as unknown[]).forEach((rc, ci) => {
          const cbase = `${base}.updateComponents.components[${ci}]`;
          if (typeof rc !== 'object' || rc === null || Array.isArray(rc)) {
            errors.push({ path: cbase, message: 'component must be an object like {"id":"...","component":"Text",...props}' });
            return;
          }
          const c = rc as Record<string, unknown>;
          if (typeof c.id !== 'string' || c.id === '') {
            errors.push({ path: `${cbase}.id`, message: 'is required: a non-empty string id' });
          }
          if (!isComponentName(c.component)) {
            errors.push({
              path: `${cbase}.component`,
              message:
                c.component === undefined
                  ? `is required; one of: ${COMPONENT_NAMES.join(', ')}`
                  : `unknown component ${JSON.stringify(c.component)}; allowed: ${COMPONENT_NAMES.join(', ')}`,
            });
            return;
          }
          const r = (componentSchemas[c.component] as z.ZodType).safeParse(c);
          if (!r.success) {
            errors.push(...issueErrors(cbase, r.error.issues));
            return;
          }
          const comp = r.data as Record<string, unknown>;
          errors.push(...actionErrors(comp, cbase));
          errors.push(...semanticChartErrors(comp, cbase));
          const prev = d.components.get(comp.id as string);
          // duplicate id inside the same message batch is a mistake; replacing an existing one is an update
          if (prev && prev.path.startsWith(base) && !prev.path.startsWith('(existing')) {
            errors.push({ path: `${cbase}.id`, message: `duplicate component id "${comp.id as string}" (also at ${prev.path})` });
          }
          d.components.set(comp.id as string, { comp, path: cbase });
        });
      }
    }
    if (errors.length === errCount) out.push(parsed.data as unknown as A2uiMessage);
  });

  // End-of-batch structure checks per touched surface.
  for (const sid of touched) {
    const d = drafts.get(sid);
    if (!d) continue;
    errors.push(...structureErrors(sid, d));
  }

  return errors.length === 0 ? { ok: true, messages: out } : { ok: false, errors };
}

/** Literal chart data (row keys, VegaChart rows) checked per component. */
function semanticChartErrors(comp: Record<string, unknown>, base: string): ValidationError[] {
  const out: ValidationError[] = [];
  const name = comp.component as string;
  if ((CHART_COMPONENTS as readonly string[]).includes(name) || name === 'Table') {
    const data = comp[name === 'Table' ? 'rows' : 'data'];
    if (Array.isArray(data)) out.push(...chartKeyErrors(comp, base, data));
    if (name === 'VegaChart') {
      const values = (comp.spec as { data?: { values?: unknown } } | undefined)?.data?.values;
      if (Array.isArray(values) && values.length > MAX_CHART_ROWS) {
        out.push({ path: `${base}.spec.data.values`, message: `${values.length} rows; at most ${MAX_CHART_ROWS} allowed (GUI-6)` });
      }
    }
  }
  return out;
}

/** Bound chart data (resolved from the final data model) must respect the 500-row cap. */
function boundDataErrors(d: Draft, at: (id: string) => string): ValidationError[] {
  const out: ValidationError[] = [];
  for (const [id, { comp }] of d.components) {
    const name = comp.component as string;
    if (!((CHART_COMPONENTS as readonly string[]).includes(name) || name === 'Table')) continue;
    const prop = name === 'Table' ? 'rows' : 'data';
    const data = comp[prop];
    if (isBinding(data)) {
      const resolved = resolvePointer(d.dataModel, data.path);
      if (Array.isArray(resolved) && resolved.length > MAX_CHART_ROWS) {
        out.push({ path: `${at(id)}.${prop}`, message: `bound data at ${data.path} has ${resolved.length} rows; at most ${MAX_CHART_ROWS} allowed (GUI-6)` });
      }
    }
  }
  return out;
}

function structureErrors(sid: string, d: Draft): ValidationError[] {
  const out: ValidationError[] = [];
  const at = (id: string) => d.components.get(id)?.path ?? `surface "${sid}"`;
  out.push(...boundDataErrors(d, at));
  if (d.components.size > 0 && !d.components.has(ROOT_COMPONENT_ID)) {
    out.push({
      path: `surface "${sid}"`,
      message: `needs a component with id "${ROOT_COMPONENT_ID}" (the root of the tree)`,
    });
  }
  for (const [id, { comp }] of d.components) {
    for (const ref of childRefs(comp)) {
      if (!d.components.has(ref)) {
        out.push({ path: at(id), message: `references missing component "${ref}"; add a component with that id` });
      }
    }
    if (comp.component === 'StatGroup') {
      for (const ref of childRefs(comp)) {
        const t = d.components.get(ref)?.comp;
        if (t && t.component !== 'StatTile') {
          out.push({ path: at(id), message: `StatGroup.tiles must reference StatTile components; "${ref}" is ${String(t.component)}` });
        }
      }
    }
    if (comp.component === 'Form') {
      const sub = d.components.get(comp.submit as string)?.comp;
      if (sub && sub.component !== 'Button') {
        out.push({ path: at(id), message: `Form.submit must reference a Button; "${String(comp.submit)}" is ${String(sub.component)}` });
      }
    }
  }
  // cycle detection from root
  if (d.components.has(ROOT_COMPONENT_ID)) {
    const state = new Map<string, 1 | 2>();
    const visit = (id: string, stack: string[]) => {
      if (state.get(id) === 2) return;
      if (state.get(id) === 1) {
        out.push({ path: at(id), message: `component tree has a cycle: ${[...stack, id].join(' -> ')}` });
        return;
      }
      state.set(id, 1);
      const c = d.components.get(id);
      if (c) for (const r of childRefs(c.comp)) if (d.components.has(r)) visit(r, [...stack, id]);
      state.set(id, 2);
    };
    visit(ROOT_COMPONENT_ID, []);
  }
  return out;
}

export type { TarryComponent };

/** Format errors as plain text for an LLM retry prompt. */
export function formatErrorsForLlm(errors: ValidationError[]): string {
  return errors.map((e, i) => `${i + 1}. ${e.path}: ${e.message}`).join('\n');
}
