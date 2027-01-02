import { AGUI_BROADCAST_EVENT, userChannel, type ReleaseFlags } from '@tarry/shared';
import type { RealtimeChannel } from '@supabase/supabase-js';
import type { Unsubscribe, TarryDb } from './types.js';

/**
 * Tables in the `supabase_realtime` publication (supabase/migrations/..._realtime.sql). Other tables
 * (reminders, agent_profiles, subscriptions...) are refreshed by mutations, focus and resubscribe instead.
 */
export const WATCHED_TABLES = [
  'messages',
  'conversations',
  'ui_surfaces',
  'agent_jobs',
  'devices',
  'todos',
  'todo_categories',
  'bookmarks',
  'bookmark_categories',
  'storage_folders',
  'storage_files',
  'notepad_notes',
  'calendar_events',
  'file_transfers',
] as const;

/**
 * The tables to subscribe to. A table of an unreleased stage is left out: production does not have it, and one missing
 * table makes the whole change channel fail, chat included.
 */
export function watchedTables(flags: ReleaseFlags): readonly string[] {
  return flags.petSync ? [...WATCHED_TABLES, 'pets'] : WATCHED_TABLES;
}
/** Broadcast event sent by `force-release-core` on `user:{uid}`. */
export const CORE_RELEASED_EVENT = 'core_released';
export type WatchedTable = (typeof WATCHED_TABLES)[number];

export type RealtimeStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'closed';

export interface DbChange {
  table: string;
  eventType: 'INSERT' | 'UPDATE' | 'DELETE';
  new: Record<string, unknown> | null;
  old: Record<string, unknown> | null;
}

export interface RealtimeHubEvents {
  /** One AG-UI broadcast payload (`{ runId, seq, event | ref }`), unvalidated. */
  onAgui?: (payload: unknown) => void;
  onDbChange?: (change: DbChange) => void;
  /** The Core PC was force-released from another device (edge function `force-release-core` broadcast). */
  onCoreReleased?: (info: { deviceId: string | null; at: string | null }) => void;
  /** Fired on every (re)subscription; `reconnect` is true from the second time on: refetch everything missed. */
  onSubscribed?: (info: { reconnect: boolean }) => void;
  onStatus?: (status: RealtimeStatus) => void;
}

export interface RealtimeHub {
  /** Joins `user:{uid}` (private broadcast) and the Postgres Changes channel. Idempotent. */
  start(): Promise<void>;
  stop(): Promise<void>;
  readonly status: RealtimeStatus;
  addListener(events: RealtimeHubEvents): Unsubscribe;
}

export interface RealtimeHubOptions {
  /** Delay before re-creating a channel that errored (ms). Default 2000, doubled up to 30 s. */
  retryBaseMs?: number;
  tables?: readonly string[];
}

/**
 * Owns the realtime channels of the signed-in user:
 *  - private broadcast `user:{uid}` event `agui` (AG-UI envelopes from the Core runtime);
 *  - one Postgres Changes channel for the data tables (used to invalidate caches).
 * supabase-js re-joins dropped sockets itself; on CHANNEL_ERROR / TIMED_OUT the hub rebuilds the channel with
 * backoff and tells listeners to resync.
 */
export function createRealtimeHub(
  supabase: TarryDb,
  userId: () => Promise<string>,
  opts: RealtimeHubOptions = {},
): RealtimeHub {
  const listeners = new Set<RealtimeHubEvents>();
  let status: RealtimeStatus = 'idle';
  let broadcast: RealtimeChannel | null = null;
  let changes: RealtimeChannel | null = null;
  let started = false;
  let everSubscribed = false;
  let retryMs = opts.retryBaseMs ?? 2000;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;
  const tables = opts.tables ?? WATCHED_TABLES;

  const emit = <K extends keyof RealtimeHubEvents>(k: K, ...args: Parameters<NonNullable<RealtimeHubEvents[K]>>) => {
    for (const l of [...listeners]) {
      const fn = l[k] as ((...a: unknown[]) => void) | undefined;
      try {
        fn?.(...args);
      } catch {
        /* a bad listener must not break the stream */
      }
    }
  };
  const setStatus = (s: RealtimeStatus) => {
    if (status === s) return;
    status = s;
    emit('onStatus', s);
  };

  async function teardown() {
    const chans = [broadcast, changes];
    broadcast = null;
    changes = null;
    await Promise.all(chans.map((c) => (c ? supabase.removeChannel(c).catch(() => undefined) : undefined)));
  }

  async function connect(): Promise<void> {
    const gen = ++generation;
    const uid = await userId();
    await supabase.realtime.setAuth();
    if (gen !== generation || !started) return;

    let pendingSubscribes = 2;
    let failed = false;
    const onChannelStatus = () => (s: string) => {
      if (gen !== generation) return;
      if (s === 'SUBSCRIBED') {
        pendingSubscribes -= 1;
        if (pendingSubscribes === 0 && !failed) {
          retryMs = opts.retryBaseMs ?? 2000;
          setStatus('connected');
          emit('onSubscribed', { reconnect: everSubscribed });
          everSubscribed = true;
        }
      } else if ((s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') && !failed) {
        failed = true;
        scheduleRetry();
      }
    };

    broadcast = supabase
      .channel(userChannel(uid), { config: { private: true } })
      .on('broadcast', { event: AGUI_BROADCAST_EVENT }, (msg) => emit('onAgui', msg.payload))
      .on('broadcast', { event: CORE_RELEASED_EVENT }, (msg) => {
        const p = (msg.payload ?? {}) as { device_id?: unknown; at?: unknown };
        emit('onCoreReleased', {
          deviceId: typeof p.device_id === 'string' ? p.device_id : null,
          at: typeof p.at === 'string' ? p.at : null,
        });
      })
      .subscribe(onChannelStatus());

    // private: the project does not allow public Realtime channels (policy: migration 0010)
    let ch = supabase.channel(`db:${uid}`, { config: { private: true } });
    for (const table of tables) {
      const handler = (p: { eventType: DbChange['eventType']; new: unknown; old: unknown }) =>
        emit('onDbChange', {
          table,
          eventType: p.eventType,
          new: isEmpty(p.new) ? null : (p.new as Record<string, unknown>),
          old: isEmpty(p.old) ? null : (p.old as Record<string, unknown>),
        });
      // Postgres Changes cannot filter DELETE events, so deletes are subscribed unfiltered (RLS still applies to the rest)
      const filter = `user_id=eq.${uid}`;
      ch = ch
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table, filter }, handler as never)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table, filter }, handler as never)
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table }, handler as never);
    }
    changes = ch.subscribe(onChannelStatus());
  }

  function scheduleRetry() {
    if (!started) return;
    setStatus('reconnecting');
    if (retryTimer) return;
    const wait = retryMs;
    retryMs = Math.min(retryMs * 2, 30_000);
    retryTimer = setTimeout(async () => {
      retryTimer = null;
      if (!started) return;
      await teardown();
      try {
        await connect();
      } catch {
        scheduleRetry();
      }
    }, wait);
  }

  return {
    get status() {
      return status;
    },
    addListener(events) {
      listeners.add(events);
      return () => {
        listeners.delete(events);
      };
    },
    async start() {
      if (started) return;
      started = true;
      setStatus('connecting');
      try {
        await connect();
      } catch (e) {
        started = false;
        setStatus('idle');
        throw e;
      }
    },
    async stop() {
      started = false;
      generation++;
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
      await teardown();
      setStatus('closed');
    },
  };
}

function isEmpty(v: unknown): boolean {
  return v == null || (typeof v === 'object' && Object.keys(v as object).length === 0);
}
