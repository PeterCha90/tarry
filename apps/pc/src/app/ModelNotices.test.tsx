import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ModelsPort, ModelsState } from '../data/ports';
import { renderApp } from '../test/render';

// the mock's store can be written to; the port type hides that
type MockModels = ModelsPort & { update(f: (m: ModelsState) => ModelsState): void };

const push = (client: { models: ModelsPort }, n: ModelsState['unavailable'][number]) =>
  act(() => (client.models as MockModels).update((m) => ({ ...m, unavailable: [...m.unavailable, n] })));

describe('model notices', () => {
  it('toasts once per new notice, from any screen', async () => {
    const { client } = renderApp({ route: '/chat' });
    const gone = { engine: 'claude-code', model: 'claude-old-1', slot: 'wiki' } as const;
    push(client, gone);
    expect(await screen.findAllByText(/위키 정리 모델\(claude-old-1\)/)).toHaveLength(1);

    // Same notice again, and an unrelated store change: still one toast.
    act(() => (client.models as MockModels).update((m) => ({ ...m, unavailable: [{ ...gone }] })));
    act(() => (client.models as MockModels).update((m) => ({ ...m, catalog: { ...m.catalog } })));
    expect(screen.getAllByText(/위키 정리 모델\(claude-old-1\)/)).toHaveLength(1);

    push(client, { engine: 'claude-code', model: 'claude-old-2', slot: 'light' });
    expect(await screen.findAllByText(/가벼운 작업 모델\(claude-old-2\)/)).toHaveLength(1);
    expect(screen.getAllByText(/위키 정리 모델\(claude-old-1\)/)).toHaveLength(1);
  });
});
