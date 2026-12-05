import type { AgentProfile } from '@tarry/shared';
import { TarryError, unwrap } from './errors.js';
import type { BinaryLike, ClientContext } from './types.js';

export const AVATAR_BUCKET = 'avatars';
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const AVATAR_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export const DEFAULT_AGENT_NAME = '태리';

/** PROF-1: the 10 preset dogs. Artwork is bundled by the apps, keyed by these ids. */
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

  async function patch(values: Partial<Pick<AgentProfile, 'name' | 'image_url' | 'preset_id'>>): Promise<AgentProfile> {
    const userId = await ctx.userId();
    const res = await supabase
      .from('agent_profiles')
      .upsert({ user_id: userId, ...values }, { onConflict: 'user_id' })
      .select('*')
      .single();
    return unwrap(res) as unknown as AgentProfile;
  }

  return {
    async get() {
      const userId = await ctx.userId();
      const res = await supabase.from('agent_profiles').select('*').eq('user_id', userId).maybeSingle();
      if (res.error) throw new TarryError('unknown', res.error.message, res.error);
      return (
        (res.data as unknown as AgentProfile | null) ?? {
          user_id: userId,
          name: DEFAULT_AGENT_NAME,
          image_url: null,
          preset_id: 'dog-01',
          updated_at: new Date(ctx.now()).toISOString(),
        }
      );
    },

    setName(name) {
      const n = name.trim();
      if (n.length < 1 || n.length > 40) return Promise.reject(new TarryError('validation', '이름은 1~40자로 정해 주세요'));
      return patch({ name: n });
    },

    setPreset(presetId) {
      if (!isDogPresetId(presetId)) return Promise.reject(new TarryError('validation', 'unknown preset'));
      return patch({ preset_id: presetId, image_url: null });
    },

    async uploadAvatar(file) {
      if (!AVATAR_MIME_TYPES.includes(file.contentType)) {
        throw new TarryError('validation', 'PNG, JPG, WEBP 이미지만 쓸 수 있어요');
      }
      const bytes = await toBytes(file.data);
      if (bytes.byteLength > AVATAR_MAX_BYTES) throw new TarryError('validation', '이미지는 5MB까지 올릴 수 있어요');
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
