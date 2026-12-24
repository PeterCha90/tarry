import type { CatalogView, Engine } from '@tarry/shared';
import type { TarryClient as Sdk } from '@tarry/client';
import type { CatalogPort, EngineOptionPatch, ReauthProof, GmailPort, GmailStatus, UsagePort, UsageSummary, UsageTotals } from '../ports';
import type { LocalSettings, SettingsStore } from './platform';
import type { RuntimeController } from './runtime';

type Control = Pick<RuntimeController, 'control'>;

/** The runtime owns the skills and MCP registry; every call is one control command. */
export function createCatalogPort(runtime: Control): CatalogPort {
  return {
    async get() {
      const res = await runtime.control({ action: 'catalog_get' });
      return res.catalog as CatalogView;
    },
    async installSkill(source, replace) {
      await runtime.control({ action: 'skill_install', source, ...(replace ? { replace } : {}) });
    },
    async removeSkill(name) {
      await runtime.control({ action: 'skill_remove', name });
    },
    async addMcp(name, server, replace) {
      await runtime.control({ action: 'mcp_add', name, server, ...(replace ? { replace } : {}) });
    },
    async removeMcp(name) {
      await runtime.control({ action: 'mcp_remove', name });
    },
    async setEnabled(kind, name, enabled) {
      await runtime.control({ action: 'catalog_set_enabled', kind, name, enabled });
    },
    async importFound(kind, name) {
      await runtime.control({ action: 'catalog_import', kind, name });
    },
  };
}

/**
 * Force release, last step. The password was checked when the code was requested; the server releases only
 * after the emailed code is checked too, so that check has to come first.
 */
export function createForceRelease(sdk: Pick<Sdk, 'auth' | 'devices'>) {
  return async (proof: ReauthProof): Promise<void> => {
    await sdk.auth.completeReauth({ code: proof.code });
    await sdk.devices.forceReleaseCore(sdk.auth);
  };
}

/** Turning writes off must not fail silently: when the running runtime cannot be told, the stored value goes back. */
export function createAllowWritesSetter(settings: Pick<SettingsStore, 'getSnapshot' | 'patch'>, runtime: Pick<RuntimeController, 'reloadConfig'>) {
  return async (enabled: LocalSettings['allowWrites']): Promise<void> => {
    const previous = settings.getSnapshot().allowWrites;
    settings.patch({ allowWrites: enabled });
    try {
      await runtime.reloadConfig();
    } catch (e) {
      settings.patch({ allowWrites: previous });
      throw e;
    }
  };
}

/** Model or thinking level of one engine; null clears it. Like writes, a change the runtime did not take is put back. */
export function createEngineOptionSetter(settings: Pick<SettingsStore, 'getSnapshot' | 'patch'>, runtime: Pick<RuntimeController, 'reloadConfig'>) {
  return async (engine: Engine, patch: EngineOptionPatch): Promise<void> => {
    const previous = settings.getSnapshot().engineOptions ?? {};
    const next = { ...(previous[engine] ?? {}) };
    for (const key of ['model', 'wikiModel', 'lightModel', 'thinking'] as const) {
      const v = patch[key];
      if (v === undefined) continue;
      if (v === null || v.trim() === '') delete next[key];
      else next[key] = v.trim();
    }
    settings.patch({ engineOptions: { ...previous, [engine]: next } });
    try {
      await runtime.reloadConfig();
    } catch (e) {
      settings.patch({ engineOptions: previous });
      throw e;
    }
  };
}

function toGmailStatus(v: unknown): GmailStatus | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.configured !== 'boolean' || typeof o.connected !== 'boolean') return null;
  return {
    configured: o.configured,
    connected: o.connected,
    ...(typeof o.email === 'string' && o.email ? { email: o.email } : {}),
    ...(o.needsReconnect === true ? { needsReconnect: true } : {}),
  };
}

/** A `gmail_status` SSE event, however the runtime wraps it (bare, inside an AG-UI custom event, or under `status`). */
export function gmailStatusFromEvent(payload: unknown): GmailStatus | null {
  const p = payload as Record<string, unknown> | null;
  if (!p || typeof p !== 'object') return null;
  const ev = (p.event && typeof p.event === 'object' ? p.event : p) as Record<string, unknown>;
  if (ev.type !== 'gmail_status' && ev.name !== 'gmail_status') return null;
  return toGmailStatus(ev.value) ?? toGmailStatus(ev.status) ?? toGmailStatus(ev);
}

/** Gmail lives in the runtime: status, connect (the runtime returns the Google URL) and disconnect are control commands. */
export function createGmailPort(runtime: Pick<RuntimeController, 'control' | 'onEvent'>, openExternal: (url: string) => Promise<void>): GmailPort {
  return {
    async status() {
      try {
        return toGmailStatus(await runtime.control({ action: 'gmail_status' }));
      } catch {
        return null;
      }
    },
    async connect() {
      const res = await runtime.control({ action: 'gmail_connect' });
      if (typeof res.authUrl !== 'string' || !res.authUrl) throw new Error('gmail_connect returned no authUrl');
      await openExternal(res.authUrl);
    },
    async disconnect() {
      await runtime.control({ action: 'gmail_disconnect' });
    },
    subscribe(cb) {
      return runtime.onEvent((payload) => {
        const s = gmailStatusFromEvent(payload);
        if (s) cb(s);
      });
    },
  };
}

const isTotals = (v: unknown): v is UsageTotals => {
  const o = v as Record<string, unknown> | null;
  return !!o && typeof o.costUsd === 'number' && typeof o.runs === 'number' && typeof o.tokens === 'number';
};

function toUsageSummary(v: unknown): UsageSummary | null {
  const o = v as Record<string, unknown> | null;
  if (!o || !isTotals(o.today) || !isTotals(o.last7) || !isTotals(o.last30) || !Array.isArray(o.byKind)) return null;
  return {
    today: o.today,
    last7: o.last7,
    last30: o.last30,
    byKind: o.byKind.filter((k): k is UsageSummary['byKind'][number] => isTotals(k) && typeof (k as { kind?: unknown }).kind === 'string'),
    unpricedRuns: typeof o.unpricedRuns === 'number' ? o.unpricedRuns : 0,
  };
}

/** The usage log lives in the runtime. A runtime from before this command answers with an error: that reads as "unknown". */
export function createUsagePort(runtime: Control): UsagePort {
  return {
    async summary() {
      try {
        return toUsageSummary((await runtime.control({ action: 'usage_get' })).usage);
      } catch {
        return null;
      }
    },
  };
}
