import { displayAgentName, resolveLanguage, type AgentProfile, type Language } from '@tarry/shared';
import { tr } from './messages.js';
import { TarryError, unwrap } from './errors.js';
import type { BinaryLike, ClientContext } from './types.js';

export const AVATAR_BUCKET = 'avatars';
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
/** Korean default agent name; use `defaultAgentName(lang)` / `displayAgentName(name, lang)` from @tarry/shared for display. */
export const DEFAULT_AGENT_NAME = '태리';

/** PROF-1: the 11 preset dogs. Artwork is bundled by the apps, keyed by these ids. */
export const DOG_PRESET_IDS = [
  'dog-01',
  'dog-02',
  'dog-03',
  'dog-04',
  'dog-05',
  'dog-06',
  'dog-07',
  'dog-08',
  'dog-09',
  'dog-10',
  'dog-11',
] as const;
export type DogPresetId = (typeof DOG_PRESET_IDS)[number];

export const isDogPresetId = (v: unknown): v is DogPresetId =>
  typeof v === 'string' && (DOG_PRESET_IDS as readonly string[]).includes(v);

export interface AvatarUpload {
  data: BinaryLike;
  contentType: (typeof AVATAR_MIME_TYPES)[number];
}

export interface ProfileApi {
  get(): Promise<AgentProfile>;
  /**
   * App language of this account (`profiles.locale`). A never-chosen account (NULL) resolves to the device language.
   * Also updates `client.language`.
   */
  getLanguage(): Promise<Language>;
  /** Persists the choice to `profiles.locale` (also updates `client.language` immediately; reverts it if the write fails). */
  setLanguage(lang: Language): Promise<void>;
  /** PROF-3 */
  setName(name: string): Promise<AgentProfile>;
  /** PROF-1: choose one of the 10 presets (clears a custom image). */
  setPreset(presetId: DogPresetId): Promise<AgentProfile>;
  /**
   * PROF-2: uploads to the public `avatars` bucket (`{uid}/avatar-{timestamp}.{ext}`) and points the profile at it.
   * Needs the bucket from supabase/migrations/..._storage.sql (5 MB, png/jpeg/webp).
   */
  uploadAvatar(file: AvatarUpload): Promise<AgentProfile>;
}

async function toBytes(data: BinaryLike): Promise<Uint8Array> {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(await data.arrayBuffer());
}

const EXT: Record<(typeof AVATAR_MIME_TYPES)[number], string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

export function createProfileApi(ctx: ClientContext): ProfileApi {
  const { supabase } = ctx;

  let languageWrites = 0; // bumped by setLanguage so an older in-flight getLanguage cannot overwrite the choice
  const show = (p: AgentProfile): AgentProfile => ({ ...p, name: displayAgentName(p.name, ctx.language()) });

  async function patch(values: Partial<Pick<AgentProfile, 'name' | 'image_url' | 'preset_id'>>): Promise<AgentProfile> {
    const userId = await ctx.userId();
    const res = await supabase
      .from('agent_profiles')
      .upsert({ user_id: userId, ...values }, { onConflict: 'user_id' })
      .select('*')
      .single();
    return show(unwrap(res) as unknown as AgentProfile);
  }

  return {
    async getLanguage() {
      const seq = languageWrites;
      const userId = await ctx.userId();
      const res = await supabase.from('profiles').select('locale').eq('id', userId).maybeSingle();
      if (res.error) throw new TarryError('unknown', res.error.message, res.error);
      // the user changed the language while this read was in flight: the read is stale, the choice wins
      if (seq !== languageWrites) return ctx.languageStore.get();
      const stored = res.data?.locale ?? null;
      if (stored === null && ctx.languageStore.isExplicit()) {
        // chosen before sign-in (login screen): the account adopts it
        const chosen = ctx.languageStore.get();
        await supabase.from('profiles').update({ locale: chosen }).eq('id', userId);
        return chosen;
      }
      const lang = resolveLanguage(stored, ctx.deviceLocales());
      // a stored value is an explicit choice; NULL keeps following the device
      ctx.languageStore.set(lang, { explicit: stored !== null });
      return lang;
    },

    async setLanguage(lang) {
      languageWrites += 1;
      const prev = ctx.languageStore.get();
      const prevExplicit = ctx.languageStore.isExplicit();
      ctx.languageStore.set(lang); // optimistic
      try {
        const userId = await ctx.userId();
        const res = await supabase.from('profiles').update({ locale: lang }).eq('id', userId);
        if (res.error) throw new TarryError('unknown', res.error.message, res.error);
      } catch (e) {
        ctx.languageStore.set(prev, { explicit: prevExplicit });
        throw e;
      }
    },

    async get() {
      const userId = await ctx.userId();
      const res = await supabase.from('agent_profiles').select('*').eq('user_id', userId).maybeSingle();
      if (res.error) throw new TarryError('unknown', res.error.message, res.error);
      return show(
        (res.data as unknown as AgentProfile | null) ?? {
          user_id: userId,
          name: DEFAULT_AGENT_NAME,
          image_url: null,
          preset_id: 'dog-01',
          updated_at: new Date(ctx.now()).toISOString(),
        },
      );
    },

    setName(name) {
      const n = name.trim();
      if (n.length < 1 || n.length > 40) return Promise.reject(new TarryError('validation', tr(ctx.language(), 'agentNameLength')));
      return patch({ name: n });
    },

    setPreset(presetId) {
      if (!isDogPresetId(presetId)) return Promise.reject(new TarryError('validation', 'unknown preset'));
      return patch({ preset_id: presetId, image_url: null });
    },

    async uploadAvatar(file) {
      if (!AVATAR_MIME_TYPES.includes(file.contentType)) {
        throw new TarryError('validation', tr(ctx.language(), 'imageTypes'));
      }
      const bytes = await toBytes(file.data);
      if (bytes.byteLength > AVATAR_MAX_BYTES) throw new TarryError('validation', tr(ctx.language(), 'imageSize'));
      const userId = await ctx.userId();
      const path = `${userId}/avatar-${ctx.now()}.${EXT[file.contentType]}`;
      const up = await supabase.storage.from(AVATAR_BUCKET).upload(path, bytes, {
        contentType: file.contentType,
        upsert: false,
      });
      if (up.error) throw new TarryError('unknown', up.error.message, up.error);
      const { data } = supabase.storage.from(AVATAR_BUCKET).getPublicUrl(path);
      try {
        return await patch({ image_url: data.publicUrl, preset_id: null });
      } catch (e) {
        await supabase.storage.from(AVATAR_BUCKET).remove([path]); // best effort: do not leave an orphan
        throw e;
      }
    },
  };
}
