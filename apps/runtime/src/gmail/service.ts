import { randomBytes } from 'node:crypto';
import { DEFAULT_LANGUAGE, type Language } from '@tarry/shared';
import { rt } from '../i18n.js';
import { errMessage, type Logger } from '../log.js';
import { GmailApi, GmailAuthError } from './api.js';
import {
  buildAuthUrl,
  exchangeCode,
  GMAIL_SCOPES,
  InvalidGrantError,
  makePkce,
  refreshAccessToken,
  revokeToken,
  startLoopback,
  type FetchFn,
  type Loopback,
  type OAuthClient,
} from './oauth.js';
import { deleteVault, parseKey, readVault, writeVault } from './vault.js';

export interface GmailStatus {
  configured: boolean;
  connected: boolean;
  email?: string;
  needsReconnect?: boolean;
}

export interface GmailSettings {
  vaultKey?: string;
  clientId?: string;
  clientSecret?: string;
}

export interface GmailServiceDeps {
  stateDir: string;
  userId: string;
  /** Read on every use: the PC may push new config with reload_config. */
  settings: () => GmailSettings;
  log: Logger;
  /** A connect finished or failed, or the connection needs a new sign-in. */
  onStatus?: (s: GmailStatus) => void;
  language?: () => Promise<Language>;
  fetch?: FetchFn;
  now?: () => number;
  connectTimeoutMs?: number;
}

/** Access tokens are used until this long before they expire. */
const EXPIRY_MARGIN_MS = 60_000;

/**
 * The user's Gmail connection on this PC: sealed refresh token, in-memory access token, OAuth connect flow.
 * Nothing here logs tokens, codes or mail content.
 */
export class GmailService {
  private access: { token: string; expiresAt: number } | null = null;
  private refreshing: Promise<string> | null = null;
  private needsReconnect = false;
  private pending: Loopback | null = null;

  constructor(private readonly d: GmailServiceDeps) {}

  private get f(): FetchFn {
    return this.d.fetch ?? fetch;
  }
  private now(): number {
    return this.d.now ? this.d.now() : Date.now();
  }
  private async lang(): Promise<Language> {
    return (await this.d.language?.().catch(() => undefined)) ?? DEFAULT_LANGUAGE;
  }
  private oauthClient(): OAuthClient | null {
    const s = this.d.settings();
    if (!s.clientId) return null;
    return { clientId: s.clientId, ...(s.clientSecret ? { clientSecret: s.clientSecret } : {}) };
  }
  private key(): string | null {
    const k = this.d.settings().vaultKey;
    return k && parseKey(k) ? k : null;
  }
  get configured(): boolean {
    return !!this.key() && !!this.oauthClient();
  }

  async status(): Promise<GmailStatus> {
    if (!this.configured) return { configured: false, connected: false };
    const v = await readVault(this.d.stateDir, this.d.userId, this.key() as string);
    if (!v) return { configured: true, connected: false };
    return { configured: true, connected: true, email: v.email, ...(this.needsReconnect ? { needsReconnect: true } : {}) };
  }

  private async emit(): Promise<void> {
    try {
      this.d.onStatus?.(await this.status());
    } catch (e) {
      this.d.log.warn('gmail status emit failed', errMessage(e));
    }
  }

  /** Starts the sign-in: a listener on 127.0.0.1 and the Google URL to open. A new call replaces the previous one. */
  async connect(): Promise<{ authUrl: string }> {
    const client = this.oauthClient();
    const key = this.key();
    if (!client || !key) throw new Error(rt(await this.lang(), 'gmailNotReady'));
    this.pending?.close();
    this.pending = null;

    const state = randomBytes(24).toString('base64url');
    const { verifier, challenge } = makePkce();
    const lang = await this.lang();
    let loop: Loopback | null = null;
    const release = () => {
      if (this.pending === loop) this.pending = null;
    };
    loop = await startLoopback({
      state,
      lang,
      ...(this.d.connectTimeoutMs ? { timeoutMs: this.d.connectTimeoutMs } : {}),
      onCode: async (code) => {
        release();
        try {
          const t = await exchangeCode(this.f, client, { code, verifier, redirectUri: (loop as Loopback).redirectUri });
          const granted = new Set(t.scope.split(/\s+/));
          if (!t.refreshToken || !GMAIL_SCOPES.every((s) => granted.has(s))) {
            this.d.log.warn('gmail connect: missing refresh token or scope');
            await this.emit();
            return false;
          }
          const profile = await new GmailApi({ token: async () => t.accessToken, invalidate: () => undefined }, this.f).profile();
          await writeVault(this.d.stateDir, this.d.userId, key, {
            refreshToken: t.refreshToken,
            email: profile.emailAddress,
            scope: t.scope,
            connectedAt: new Date(this.now()).toISOString(),
          });
          this.access = { token: t.accessToken, expiresAt: this.now() + t.expiresInSec * 1000 };
          this.needsReconnect = false;
          await this.emit();
          return true;
        } catch (e) {
          this.d.log.warn('gmail connect failed', errMessage(e));
          await this.emit();
          return false;
        }
      },
      onFail: (reason) => {
        release();
        this.d.log.info('gmail connect not completed', reason === 'access_denied' ? 'denied' : 'error');
        void this.emit();
      },
      onTimeout: () => {
        release();
        void this.emit();
      },
    });
    this.pending = loop;
    return { authUrl: buildAuthUrl({ clientId: client.clientId, redirectUri: loop.redirectUri, state, challenge }) };
  }

  /** Revokes at Google (best effort), deletes the sealed file, forgets the access token. */
  async disconnect(): Promise<GmailStatus> {
    this.pending?.close();
    this.pending = null;
    const key = this.key();
    const v = key ? await readVault(this.d.stateDir, this.d.userId, key) : null;
    if (v) await revokeToken(this.f, v.refreshToken);
    await deleteVault(this.d.stateDir, this.d.userId);
    this.access = null;
    this.needsReconnect = false;
    const s = await this.status();
    this.d.onStatus?.(s);
    return s;
  }

  /** A valid access token (cached until shortly before expiry). Throws GmailAuthError when sign-in is needed. */
  private accessToken(): Promise<string> {
    if (this.access && this.access.expiresAt - EXPIRY_MARGIN_MS > this.now()) return Promise.resolve(this.access.token);
    this.refreshing ??= this.refresh().finally(() => {
      this.refreshing = null;
    });
    return this.refreshing;
  }

  private async refresh(): Promise<string> {
    const client = this.oauthClient();
    const key = this.key();
    if (!client || !key) throw new GmailAuthError('not_configured');
    const v = await readVault(this.d.stateDir, this.d.userId, key);
    if (!v) throw new GmailAuthError('not_connected');
    try {
      const t = await refreshAccessToken(this.f, client, v.refreshToken);
      this.access = { token: t.accessToken, expiresAt: this.now() + t.expiresInSec * 1000 };
      return t.accessToken;
    } catch (e) {
      if (e instanceof InvalidGrantError) {
        this.access = null;
        if (!this.needsReconnect) {
          this.needsReconnect = true;
          await this.emit();
        }
        throw new GmailAuthError('needs_reconnect');
      }
      throw e;
    }
  }

  /** API client for tools. Throws GmailAuthError when Gmail is not ready, not connected, or needs a new sign-in. */
  async client(): Promise<{ api: GmailApi; email: string }> {
    const key = this.key();
    if (!key || !this.oauthClient()) throw new GmailAuthError('not_configured');
    const v = await readVault(this.d.stateDir, this.d.userId, key);
    if (!v) throw new GmailAuthError('not_connected');
    if (this.needsReconnect) throw new GmailAuthError('needs_reconnect');
    return {
      email: v.email,
      api: new GmailApi({ token: () => this.accessToken(), invalidate: () => void (this.access = null) }, this.f),
    };
  }

  close(): void {
    this.pending?.close();
    this.pending = null;
  }
}
