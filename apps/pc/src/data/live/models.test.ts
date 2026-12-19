import { describe, expect, it, vi } from 'vitest';
import type { ModelCatalogData } from '@tarry/shared';
import { createModelsStore } from './models';

const engines: ModelCatalogData = { codex: { fetchedAt: '2026-12-19T00:00:00Z', models: [{ id: 'm', name: 'M' }] } };
const notice = { type: 'error', code: 'model_unavailable', engine: 'codex', model: 'm', slot: 'wiki' };

function make(control: (cmd: Record<string, unknown>) => Promise<Record<string, unknown>> = async () => ({})) {
  const fn = vi.fn(control);
  return { store: createModelsStore({ control: fn }), control: fn };
}

describe('models store', () => {
  it('starts empty', () => {
    expect(make().store.getSnapshot()).toEqual({ catalog: {}, unavailable: [] });
  });

  it('takes the catalog from a models status line', () => {
    const { store } = make();
    store.onStatus({ type: 'models', engines });
    expect(store.getSnapshot().catalog).toEqual(engines);
  });

  it('collects model_unavailable notices once', () => {
    const { store } = make();
    store.onStatus(notice);
    store.onStatus(notice);
    expect(store.getSnapshot().unavailable).toEqual([{ engine: 'codex', model: 'm', slot: 'wiki' }]);
  });

  it('ignores lines of the wrong shape', () => {
    const { store } = make();
    store.onStatus({ type: 'models', engines: 'oops' });
    store.onStatus({ ...notice, slot: 'nope' });
    store.onStatus({ type: 'error', code: 'other' });
    expect(store.getSnapshot()).toEqual({ catalog: {}, unavailable: [] });
  });

  it('pull() fills both from models_get and keeps state when control fails', async () => {
    const { store, control } = make(async () => ({ engines, unavailable: [{ engine: 'codex', model: 'x', slot: 'light' }] }));
    await store.pull();
    expect(control).toHaveBeenCalledWith({ action: 'models_get' });
    expect(store.getSnapshot()).toEqual({ catalog: engines, unavailable: [{ engine: 'codex', model: 'x', slot: 'light' }] });
    control.mockRejectedValueOnce(new Error('down'));
    await expect(store.pull()).resolves.toBeUndefined();
    expect(store.getSnapshot().catalog).toEqual(engines);
  });

  it('refresh() sends models_refresh and fills from the result', async () => {
    const { store, control } = make(async () => ({ engines, unavailable: [] }));
    await store.refresh();
    expect(control).toHaveBeenCalledWith({ action: 'models_refresh' });
    expect(store.getSnapshot().catalog).toEqual(engines);
  });
});
