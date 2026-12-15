import { toBase64Url, type GmailMessage } from './mime.js';
import type { FetchFn } from './oauth.js';

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me/';

/** The connection needs the user to sign in again (or was never made). Tools turn this into a short message. */
export class GmailAuthError extends Error {
  constructor(readonly reason: 'not_configured' | 'not_connected' | 'needs_reconnect') {
    super(reason);
    this.name = 'GmailAuthError';
  }
}

export class GmailApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'GmailApiError';
  }
}

export interface TokenSource {
  token(): Promise<string>;
  /** The server said 401: forget the cached access token. */
  invalidate(): void;
}

/** Thin Gmail REST client. Never logs; errors carry Google's message only. */
export class GmailApi {
  constructor(
    private readonly tokens: TokenSource,
    private readonly f: FetchFn = fetch,
  ) {}

  private async call<T>(method: 'GET' | 'POST', path: string, o: { query?: Record<string, string | string[]>; body?: unknown } = {}): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      const u = new URL(path, BASE);
      for (const [k, v] of Object.entries(o.query ?? {})) for (const x of Array.isArray(v) ? v : [v]) u.searchParams.append(k, x);
      const res = await this.f(u.toString(), {
        method,
        headers: {
          authorization: `Bearer ${await this.tokens.token()}`,
          accept: 'application/json',
          ...(o.body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(o.body === undefined ? {} : { body: JSON.stringify(o.body) }),
        signal: AbortSignal.timeout(30_000),
      });
      if (res.status === 401 && attempt === 0) {
        this.tokens.invalidate();
        continue;
      }
      const json = (await res.json().catch(() => ({}))) as { error?: { message?: string } } & Record<string, unknown>;
      if (!res.ok) throw new GmailApiError(res.status, json.error?.message ?? `Gmail request failed (${res.status})`);
      return json as T;
    }
  }

  profile(): Promise<{ emailAddress: string }> {
    return this.call('GET', 'profile');
  }

  async list(query: string, max: number): Promise<Array<{ id: string; threadId: string }>> {
    const r = await this.call<{ messages?: Array<{ id: string; threadId: string }> }>('GET', 'messages', {
      query: { q: query, maxResults: String(max) },
    });
    return r.messages ?? [];
  }

  get(id: string, format: 'full' | 'metadata', headers?: string[]): Promise<GmailMessage> {
    return this.call('GET', `messages/${encodeURIComponent(id)}`, {
      query: { format, ...(headers ? { metadataHeaders: headers } : {}) },
    });
  }

  getDraft(id: string): Promise<{ id: string; message: GmailMessage }> {
    return this.call('GET', `drafts/${encodeURIComponent(id)}`, { query: { format: 'full' } });
  }

  createDraft(mime: string, threadId?: string): Promise<{ id: string; message?: { id: string; threadId?: string } }> {
    return this.call('POST', 'drafts', { body: { message: { raw: toBase64Url(mime), ...(threadId ? { threadId } : {}) } } });
  }

  sendDraft(id: string): Promise<{ id: string; threadId?: string }> {
    return this.call('POST', 'drafts/send', { body: { id } });
  }

  sendMessage(mime: string, threadId?: string): Promise<{ id: string; threadId?: string }> {
    return this.call('POST', 'messages/send', { body: { raw: toBase64Url(mime), ...(threadId ? { threadId } : {}) } });
  }
}
