import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { AGUI_BROADCAST_EVENT, userChannel, type AguiBroadcastPayload, type Database } from '@tarry/shared';
import type { RuntimeConfig } from './config.js';
import type { Broadcaster } from './agui/hub.js';
import { errMessage, type Logger } from './log.js';

export type Sb = SupabaseClient<Database>;

export interface SessionInfo {
  userId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number | null;
}

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthError';
  }
}

/**
 * Create a Supabase client that acts as the signed-in user (RLS applies) and keeps its session fresh.
 * `onSession` is called whenever tokens rotate so the host can persist the new refresh token.
 */
export async function connectSupabase(
  config: RuntimeConfig,
  onSession: (s: SessionInfo) => void,
  log: Logger,
): Promise<{ sb: Sb; session: SessionInfo }> {
  const sb = createClient<Database>(config.supabase.url, config.supabase.anonKey, {
    auth: { autoRefreshToken: true, persistSession: false, detectSessionInUrl: false },
    realtime: { params: { eventsPerSecond: 50 } },
  });
  const { data, error } = await sb.auth.setSession({
    access_token: config.session.accessToken,
    refresh_token: config.session.refreshToken,
  });
  if (error || !data.session || !data.user) throw new AuthError(`session rejected: ${error?.message ?? 'no session'}`);

  const toInfo = (s: { access_token: string; refresh_token: string; expires_at?: number }): SessionInfo => ({
    userId: data.user!.id,
    accessToken: s.access_token,
    refreshToken: s.refresh_token,
    expiresAt: s.expires_at ?? null,
  });
  sb.auth.onAuthStateChange((event, s) => {
    if (s && (event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN')) {
      log.debug('auth token refreshed', { event });
      onSession(toInfo(s));
    }
  });
  const session = toInfo(data.session);
  return { sb, session };
}

/** Re-apply a (new) session, e.g. after `reload_config`. */
export async function replaceSession(sb: Sb, accessToken: string, refreshToken: string): Promise<void> {
  const { error } = await sb.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
  if (error) throw new AuthError(error.message);
}

/** Broadcasts AG-UI envelopes on the private `user:{uid}` channel (event `agui`). */
export class RealtimeBroadcaster implements Broadcaster {
  private channel: RealtimeChannel | null = null;
  private subscribed = false;

  constructor(
    private readonly sb: Sb,
    private readonly userId: string,
    private readonly log: Logger,
  ) {}

  async start(timeoutMs = 10_000): Promise<void> {
    await this.sb.realtime.setAuth();
    const ch = this.sb.channel(userChannel(this.userId), { config: { private: true, broadcast: { ack: false, self: false } } });
    this.channel = ch;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.log.warn('realtime broadcast channel did not subscribe in time; falling back to REST sends');
        resolve();
      }, timeoutMs);
      ch.subscribe((status, err) => {
        if (status === 'SUBSCRIBED') {
          this.subscribed = true;
          clearTimeout(timer);
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          this.subscribed = false;
          this.log.warn('realtime broadcast channel status', { status, err: err ? errMessage(err) : undefined });
        }
      });
    });
  }

  async send(payload: AguiBroadcastPayload): Promise<void> {
    const ch = this.channel;
    if (!ch) return;
    const res = await ch.send({ type: 'broadcast', event: AGUI_BROADCAST_EVENT, payload });
    if (res !== 'ok') this.log.debug('broadcast send result', { res, subscribed: this.subscribed });
  }

  async stop(): Promise<void> {
    if (this.channel) await this.sb.removeChannel(this.channel);
    this.channel = null;
  }
}

/** Throw on a PostgREST error, otherwise return the data. */
export function must<T>(res: { data: T | null; error: { message: string; code?: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data as T;
}
