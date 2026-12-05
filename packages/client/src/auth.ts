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
  /** Emailed code check passed (ms epoch). Both set and fresh => `devices.forceReleaseCore()` can succeed. */
  otpVerifiedAt: number | null;
}

export interface AuthApi {
  signUp(email: string, password: string, opts?: { redirectTo?: string; displayName?: string }): Promise<SignUpResult>;
  signInWithPassword(email: string, password: string): Promise<Session>;
  /** Sends a 6-digit code to the email. `createUser` lets OTP double as sign-up. */
  sendEmailOtp(email: string, opts?: { createUser?: boolean; redirectTo?: string }): Promise<void>;
  /** Verifies the emailed code (sign-in OTP or sign-up confirmation). */
  verifyEmailOtp(email: string, code: string, type?: 'email' | 'signup'): Promise<Session>;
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

    async signOut() {
      proof = null;
      const { error } = await supabase.auth.signOut();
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
