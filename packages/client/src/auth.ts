import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import { TarryError, toTarryError } from './errors.js';
import type { ClientContext, Unsubscribe } from './types.js';

/** How long a completed re-auth stays valid for `forceReleaseCore` (PRD 4.2). */
export const REAUTH_VALID_MS = 5 * 60_000;

export interface SignUpResult {
  user: User | null;
  session: Session | null;
  /** True when the account exists but the email must be confirmed before signing in. */
  needsEmailConfirmation: boolean;
}

export interface ReauthProof {
  userId: string;
  completedAt: number;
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
  /** Step 1 of re-auth: checks the password, then mails a code. */
  startReauth(input: { email: string; password: string }): Promise<void>;
  /** Step 2 of re-auth: checks the code. Returns the proof `forceReleaseCore` needs. */
  completeReauth(input: { email: string; code: string }): Promise<ReauthProof>;
  /** Latest valid proof, or null when none/expired. */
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

    async startReauth({ email, password }) {
      // Password check first (also refreshes the session), then the emailed code.
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw toTarryError(error);
      const otp = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
      if (otp.error) throw toTarryError(otp.error);
    },

    async completeReauth({ email, code }) {
      const { data, error } = await supabase.auth.verifyOtp({ email, token: code, type: 'email' });
      if (error) throw toTarryError(error);
      const session = requireSession(data.session);
      proof = { userId: session.user.id, completedAt: ctx.now() };
      return proof;
    },

    getReauthProof() {
      if (proof && ctx.now() - proof.completedAt > REAUTH_VALID_MS) proof = null;
      return proof;
    },

    clearReauthProof() {
      proof = null;
    },
  };
}
