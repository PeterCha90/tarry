import type { CatalogView } from '@tarry/shared';
import type { CatalogPort } from '../ports';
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
