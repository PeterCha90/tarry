import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import { TarryError, toTarryError } from './errors.js';
import { invokeFn } from './functions.js';
import type { ClientContext, Unsubscribe } from './types.js';

/** Server window (edge function `force-release-core`): password + email code must both be < 10 min old at release. */
export const REAUTH_VALID_MS = 10 * 60_000;

export interface SignUpResult {
  user: User | null;
  session: Session | null;
  /** True when the account exists but the email must be confirmed before signing in. */
  needsEmailConfirmation: boolean;
}

/** Local mirror of the server-side re-auth challenge (for the wizard UI; the server is authoritative). */
export interface ReauthProof {
  /** Password check passed (ms epoch) and the emailed code was sent. */
  passwordVerifiedAt: number | null;
  /** Emailed code check passed (ms epoch). Both set and fresh => the server accepts actions that need a re-auth. */
  otpVerifiedAt: number | null;
}

/** Sign-in providers the apps offer. Each must also be switched on in the Supabase project. */
export type OAuthProvider = 'google' | 'apple';

/** A Google / Apple sign-in in flight: open `url` in the system browser, then hand the return link to `complete`. */
export interface OAuthFlow {
  /** Consent page. Open it in the system browser or an auth session, never an embedded web view (Google refuses those). */
  url: string;
  /**
   * Finishes the sign-in with the link the browser came back on (`redirectTo?code=...`). Must run in the same app
   * session that started it: the proof it needs is kept in memory. Errors: `oauth_cancelled` when the person said no.
   */
  complete(callbackUrl: string): Promise<Session>;
}

export interface AuthApi {
  signUp(email: string, password: string, opts?: { redirectTo?: string; displayName?: string }): Promise<SignUpResult>;
  signInWithPassword(email: string, password: string): Promise<Session>;
  /** Sends a 6-digit code to the email. `createUser` lets OTP double as sign-up. */
  sendEmailOtp(email: string, opts?: { createUser?: boolean; redirectTo?: string }): Promise<void>;
  /** Verifies the emailed code (sign-in OTP or sign-up confirmation). */
  verifyEmailOtp(email: string, code: string, type?: 'email' | 'signup'): Promise<Session>;
  /**
   * Starts a Google / Apple sign-in. `redirectTo` is where the browser returns (an app link such as
   * `tarry://auth/callback`; it must be on the project's redirect allow list). Errors: `provider_disabled` when the
   * project has not switched the provider on.
   */
  startOAuth(provider: OAuthProvider, opts: { redirectTo: string }): Promise<OAuthFlow>;
  /** Ends this device's session only. */
  signOut(): Promise<void>;
  getSession(): Promise<Session | null>;
  onAuthStateChange(cb: (event: AuthChangeEvent, session: Session | null) => void): Unsubscribe;
  /**
   * Force-release step 1 (edge function `force-release-core` action `verify_password`): checks the password and
   * mails a 6-digit code. Errors: `invalid_password`, `too_many_attempts` (details.retry_after_seconds).
   */
  startReauth(input: { password: string }): Promise<void>;
  /** Step 2 (`verify_otp`): checks the emailed code. Errors: `invalid_otp`, `password_required`, `too_many_attempts`. */
  completeReauth(input: { code: string }): Promise<ReauthProof>;
  /** Fresh local re-auth state, or null when nothing was verified / the window passed. */
  getReauthProof(): ReauthProof | null;
  clearReauthProof(): void;
}

export function createAuthApi(ctx: ClientContext): AuthApi {
  const { supabase } = ctx;
  let proof: ReauthProof | null = null;

  const requireSession = (s: Session | null): Session => {
    if (!s) throw new TarryError('not_authenticated', 'no session returned');
    return s;
  };

  return {
    async signUp(email, password, opts) {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: opts?.redirectTo,
          data: opts?.displayName ? { display_name: opts.displayName } : undefined,
        },
      });
      if (error) throw toTarryError(error);
      return { user: data.user, session: data.session, needsEmailConfirmation: data.session === null };
    },

    async signInWithPassword(email, password) {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw toTarryError(error);
      return requireSession(data.session);
    },

    async sendEmailOtp(email, opts) {
      const { error } = await supabase.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: opts?.createUser ?? false, emailRedirectTo: opts?.redirectTo },
      });
      if (error) throw toTarryError(error);
    },

    async verifyEmailOtp(email, code, type = 'email') {
      const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type });
      if (error) throw toTarryError(error);
      return requireSession(data.session);
    },

    async startOAuth(provider, { redirectTo }) {
      const { oauth } = ctx;
      if (!oauth) throw new TarryError('unsupported', 'oauth sign-in needs a project url');
      // without this the browser would open on a raw error page
      if ((await oauth.providerEnabled(provider)) === false) {
        throw new TarryError('provider_disabled', `${provider} sign-in is not enabled for this project`);
      }
      const flow = oauth.createFlowClient();
      const { data, error } = await flow.auth.signInWithOAuth({
        provider,
        options: { redirectTo, skipBrowserRedirect: true },
      });
      if (error) throw toTarryError(error);
      if (!data.url) throw new TarryError('unknown', 'no sign-in url returned');

      return {
        url: data.url,
        async complete(callbackUrl) {
          const params = callbackParams(callbackUrl);
          const failure = params.error_description ?? params.error;
          if (failure) {
            throw new TarryError(params.error === 'access_denied' ? 'oauth_cancelled' : 'unknown', failure);
          }
          if (!params.code) throw new TarryError('validation', 'the sign-in link carries no code');
          const exchanged = await flow.auth.exchangeCodeForSession(params.code);
          if (exchanged.error) throw toTarryError(exchanged.error);
          const got = requireSession(exchanged.data.session);
          // hand the session to the client the app actually uses (saved, refreshed, announced to listeners)
          const set = await supabase.auth.setSession({ access_token: got.access_token, refresh_token: got.refresh_token });
          if (set.error) throw toTarryError(set.error);
          return requireSession(set.data.session);
        },
      };
    },

    async signOut() {
      proof = null;
      // 'local': the default also ends the sessions of every other device, the PC that runs AI included
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) throw toTarryError(error);
    },

    async getSession() {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw toTarryError(error);
      return data.session;
    },

    onAuthStateChange(cb) {
      const { data } = supabase.auth.onAuthStateChange((event, session) => {
        if (event === 'SIGNED_OUT') proof = null;
        cb(event, session);
      });
      return () => data.subscription.unsubscribe();
    },

    async startReauth({ password }) {
      await invokeFn(supabase, 'force-release-core', { action: 'verify_password', password });
      proof = { passwordVerifiedAt: ctx.now(), otpVerifiedAt: null };
    },

    async completeReauth({ code }) {
      await invokeFn(supabase, 'force-release-core', { action: 'verify_otp', otp: code.trim() });
      proof = { passwordVerifiedAt: proof?.passwordVerifiedAt ?? ctx.now(), otpVerifiedAt: ctx.now() };
      return proof;
    },

    getReauthProof() {
      if (proof?.passwordVerifiedAt && ctx.now() - proof.passwordVerifiedAt > REAUTH_VALID_MS) proof = null;
      return proof;
    },

    clearReauthProof() {
      proof = null;
    },
  };
}

/** Query and fragment parameters of a link. Written by hand: `URL` is unreliable for app schemes on React Native. */
export function callbackParams(url: string): Record<string, string> {
  const out: Record<string, string> = {};
  const decode = (v: string): string => {
    try {
      return decodeURIComponent(v.replace(/\+/g, ' '));
    } catch {
      return v;
    }
  };
  const read = (part: string): void => {
    for (const pair of part.split('&')) {
      if (!pair) continue;
      const eq = pair.indexOf('=');
      out[decode(eq < 0 ? pair : pair.slice(0, eq))] = eq < 0 ? '' : decode(pair.slice(eq + 1));
    }
  };
  const hash = url.indexOf('#');
  const head = hash < 0 ? url : url.slice(0, hash);
  const query = head.indexOf('?');
  if (query >= 0) read(head.slice(query + 1));
  if (hash >= 0) read(url.slice(hash + 1));
  return out;
}
