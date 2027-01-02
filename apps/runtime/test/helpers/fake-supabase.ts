import { randomUUID } from 'node:crypto';
import type { Sb } from '../../src/supabase.js';

type Row = Record<string, any>;
type Filter = (r: Row) => boolean;
type PgError = { message: string; code?: string } | null;

class Query implements PromiseLike<{ data: any; error: PgError }> {
  private mode: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private filters: Filter[] = [];
  private payload: Row | Row[] | null = null;
  private orders: Array<{ col: string; asc: boolean }> = [];
  private max = Infinity;
  private from = 0;
  private returning = false;
  private one: 'single' | 'maybe' | null = null;
  private onConflict: string[] | null = null;

  constructor(
    private readonly db: FakeSupabase,
    private readonly table: string,
  ) {}

  select(_cols?: string) {
    if (this.mode !== 'select') this.returning = true;
    return this;
  }
  insert(rows: Row | Row[]) {
    this.mode = 'insert';
    this.payload = rows;
    return this;
  }
  upsert(rows: Row | Row[], opts?: { onConflict?: string }) {
    this.mode = 'upsert';
    this.payload = rows;
    this.onConflict = opts?.onConflict?.split(',').map((s) => s.trim()) ?? ['id'];
    return this;
  }
  update(patch: Row) {
    this.mode = 'update';
    this.payload = patch;
    return this;
  }
  delete() {
    this.mode = 'delete';
    return this;
  }
  eq(col: string, v: unknown) {
    this.filters.push((r) => r[col] === v);
    return this;
  }
  neq(col: string, v: unknown) {
    this.filters.push((r) => r[col] !== v);
    return this;
  }
  in(col: string, vs: unknown[]) {
    this.filters.push((r) => vs.includes(r[col]));
    return this;
  }
  is(col: string, v: unknown) {
    this.filters.push((r) => (r[col] ?? null) === v);
    return this;
  }
  not(col: string, op: string, v: unknown) {
    if (op === 'is') this.filters.push((r) => (r[col] ?? null) !== v);
    return this;
  }
  lt(col: string, v: any) {
    this.filters.push((r) => r[col] != null && r[col] < v);
    return this;
  }
  lte(col: string, v: any) {
    this.filters.push((r) => r[col] != null && r[col] <= v);
    return this;
  }
  gt(col: string, v: any) {
    this.filters.push((r) => r[col] != null && r[col] > v);
    return this;
  }
  gte(col: string, v: any) {
    this.filters.push((r) => r[col] != null && r[col] >= v);
    return this;
  }
  /** Only the `col.is.null,col.is.null` form. */
  or(expr: string) {
    const cols = expr.split(',').map((p) => p.split('.')[0] as string);
    this.filters.push((r) => cols.some((c) => (r[c] ?? null) === null));
    return this;
  }
  /** Case-insensitive LIKE with `%` wildcards and `\\` escapes. */
  ilike(col: string, pattern: string) {
    let re = '';
    for (let i = 0; i < pattern.length; i++) {
      const c = pattern[i]!;
      if (c === '\\' && i + 1 < pattern.length) re += pattern[++i]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      else if (c === '%') re += '[\\s\\S]*';
      else if (c === '_') re += '[\\s\\S]';
      else re += c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    const rx = new RegExp(`^${re}$`, 'i');
    this.filters.push((r) => typeof r[col] === 'string' && rx.test(r[col]));
    return this;
  }
  range(from: number, to: number) {
    this.from = from;
    this.max = to - from + 1;
    return this;
  }
  order(col: string, opts?: { ascending?: boolean }) {
    this.orders.push({ col, asc: opts?.ascending ?? true });
    return this;
  }
  limit(n: number) {
    this.max = n;
    return this;
  }
  single() {
    this.one = 'single';
    return this;
  }
  maybeSingle() {
    this.one = 'maybe';
    return this;
  }

  private run(): { data: any; error: PgError } {
    const rows = (this.db.tables[this.table] ??= []);
    const matching = () => rows.filter((r) => this.filters.every((f) => f(r)));
    let out: Row[] = [];
    const inject = this.db.injectError?.(this.table, this.mode);
    if (inject) return { data: null, error: inject };

    if (this.mode === 'insert' || this.mode === 'upsert') {
      const list = Array.isArray(this.payload) ? this.payload : [this.payload as Row];
      for (const raw of list) {
        const row: Row = { id: randomUUID(), created_at: new Date().toISOString(), ...(this.db.defaults[this.table] ?? {}), ...raw };
        const unique = this.db.uniques[this.table];
        const keys = this.mode === 'upsert' ? (this.onConflict as string[]) : unique;
        const dup = keys && rows.find((r) => keys.every((k) => r[k] === row[k]));
        if (dup) {
          if (this.mode === 'insert') return { data: null, error: { message: 'duplicate key value', code: '23505' } };
          Object.assign(dup, raw);
          out.push(dup);
          continue;
        }
        rows.push(row);
        out.push(row);
      }
    } else if (this.mode === 'update') {
      out = matching();
      for (const r of out) Object.assign(r, this.payload);
    } else if (this.mode === 'delete') {
      out = matching();
      this.db.tables[this.table] = rows.filter((r) => !out.includes(r));
    } else {
      out = matching();
    }
    for (const { col, asc } of [...this.orders].reverse()) {
      out = [...out].sort((a, b) => (a[col] === b[col] ? 0 : a[col] == null ? 1 : b[col] == null ? -1 : (a[col] < b[col] ? -1 : 1) * (asc ? 1 : -1)));
    }
    out = out.slice(this.from, this.from + Math.min(this.max, this.db.maxRows));
    const returnsRows = this.mode === 'select' || this.returning;
    if (this.one) {
      if (this.one === 'single' && out.length !== 1) return { data: null, error: { message: 'no rows', code: 'PGRST116' } };
      return { data: returnsRows ? (out[0] ?? null) : null, error: null };
    }
    return { data: returnsRows ? out.map((r) => ({ ...r })) : null, error: null };
  }

  then<T1 = { data: any; error: PgError }, T2 = never>(
    onfulfilled?: ((v: { data: any; error: PgError }) => T1 | PromiseLike<T1>) | null,
    onrejected?: ((e: unknown) => T2 | PromiseLike<T2>) | null,
  ): PromiseLike<T1 | T2> {
    return Promise.resolve()
      .then(() => {
        const result = this.run();
        this.db.afterQuery?.(this.table, this.mode);
        return result;
      })
      .then(onfulfilled, onrejected);
  }
}

/** Minimal in-memory stand-in for the parts of supabase-js the runtime uses. */
export class FakeSupabase {
  tables: Record<string, Row[]> = {};
  uniques: Record<string, string[]> = { bookmark_categories: ['user_id', 'name'] };
  /** Column defaults the real schema applies. */
  defaults: Record<string, Row> = { todos: { done: false, done_at: null, category_id: null, due_at: null }, bookmarks: { is_read: false } };
  rpcCalls: Array<{ fn: string; args: unknown }> = [];
  rpcHandlers: Record<string, (args: any) => { data?: any; error?: PgError }> = {};
  injectError?: (table: string, mode: string) => PgError;
  signedOut = false;
  /** Runs after each query, for changes another device makes between two requests. */
  afterQuery?: (table: string, mode: string) => void;
  /** PostgREST's per-request row cap. */
  maxRows = Infinity;
  /** Who the server says the session belongs to; null = the client has no valid session. */
  authUser: { id: string } | null = { id: '11111111-1111-4111-8111-111111111111' };
  channelHandlers: Array<{ filter: any; cb: (p: any) => void }> = [];

  from(table: string) {
    return new Query(this, table);
  }
  async rpc(fn: string, args: unknown) {
    this.rpcCalls.push({ fn, args });
    const h = this.rpcHandlers[fn];
    const r = h ? h(args) : { data: null };
    return { data: r.data ?? null, error: r.error ?? null };
  }
  channel(_name: string) {
    const self = this;
    const ch = {
      on(_type: string, filter: unknown, cb: (p: unknown) => void) {
        self.channelHandlers.push({ filter, cb });
        return ch;
      },
      subscribe(cb?: (status: string) => void) {
        cb?.('SUBSCRIBED');
        return ch;
      },
    };
    return ch;
  }
  async removeChannel() {
    return 'ok';
  }
  auth = {
    signOut: async (_o?: unknown) => {
      this.signedOut = true;
      return { error: null };
    },
    getUser: async () =>
      this.authUser
        ? { data: { user: this.authUser }, error: null }
        : { data: { user: null }, error: { message: 'Auth session missing!' } },
  };

  seed(table: string, rows: Row[]) {
    (this.tables[table] ??= []).push(...rows);
    return this;
  }
  asSb(): Sb {
    return this as unknown as Sb;
  }
  /** Simulate a Realtime INSERT event. */
  emitInsert(table: string, row: Row) {
    for (const h of this.channelHandlers) if (h.filter?.table === table && h.filter?.event === 'INSERT') h.cb({ new: row });
  }
}
