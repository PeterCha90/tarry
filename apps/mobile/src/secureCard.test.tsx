import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { QueryClient } from '@tanstack/react-query';
import { SurfaceStore, TARRY_CATALOG_ID } from '@tarry/a2ui';
import { generateKey, openSealedJson } from '@tarry/relay/client';
import { SurfaceSlot } from '@/features/chat/SurfaceSlot';
import { createA2uiHost } from '@/data/a2uiBridge';
import { toolLabel } from '@/data/clientPorts';
import { renderScreen } from '@/test/utils';
import type { ClientRuntime } from '@/data/context';

let mockRuntime: ClientRuntime | null = null;
jest.mock('@/data/provider', () => ({
  ...jest.requireActual('@/data/provider'),
  useClientRuntime: () => mockRuntime,
}));

const V = 'v0.9.1' as const;
const NAME = '홍길동';
const BIRTH = '19900131';
const PHONE = '01012345678';

function surface(): SurfaceStore {
  const store = new SurfaceStore();
  const res = store.process([
    { version: V, createSurface: { surfaceId: 'gov', catalogId: TARRY_CATALOG_ID } },
    {
      version: V,
      updateComponents: {
        surfaceId: 'gov',
        components: [
          {
            id: 'root',
            component: 'IdentityRequest',
            title: '정부24 본인 확인',
            site: 'gov24',
            document: '주민등록등본',
            methods: [{ id: 'kakao', label: '카카오톡' }],
            fields: ['name', 'birthdate', 'phone', 'carrier'],
          },
        ],
      },
    },
  ]);
  if (!res.ok) throw new Error(JSON.stringify(res.errors));
  return store;
}

/** A runtime whose "offline queue" is the list of signed agent_jobs rows (Core away: they stay queued). */
function runtimeWith(queued: unknown[], key: Uint8Array): ClientRuntime {
  const client = {
    chat: {
      sendAgentAction: jest.fn(async (input: unknown) => {
        queued.push(JSON.parse(JSON.stringify(input)));
        return { id: 'job1', status: 'queued' };
      }),
    },
  };
  const core = {
    getSnapshot: () => ({ online: false, hasCore: true, coreName: 'PC', engine: null, availableEngines: [], queueLength: 0 }),
    subscribe: () => () => {},
  };
  const host = createA2uiHost({
    client: client as never,
    queryClient: new QueryClient(),
    core: core as never,
    openUrl: () => {},
    openScreen: () => {},
  });
  return { client: client as never, queryClient: new QueryClient(), relay: null, fileKey: async () => key, host };
}

describe('identity card on the phone while the Core is offline', () => {
  it('queues a job that holds only the sealed value', async () => {
    const queued: unknown[] = [];
    const key = generateKey();
    mockRuntime = runtimeWith(queued, key);
    const store = surface();
    await renderScreen(<SurfaceSlot surfaceIds={['gov']} store={store} />);

    await fireEvent.changeText(screen.getByLabelText('이름'), NAME);
    await fireEvent.changeText(screen.getByLabelText('생년월일'), BIRTH);
    await fireEvent.changeText(screen.getByLabelText('휴대폰 번호'), PHONE);
    await fireEvent.press(screen.getByLabelText('SKT'));
    // the card recommends no method, so nothing is preselected and send stays off until one is picked
    expect(screen.getByLabelText('보내기').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByLabelText('카카오톡'));
    await fireEvent.press(screen.getByLabelText('보내기'));
    // sealing takes real time, longer on a busy machine: wait for the job itself
    await waitFor(() => expect(queued).toHaveLength(1));
    await screen.findByText('보냈어요');

    const job = queued[0] as { action: { action: string; context: { sealed: string } } };
    expect(job.action.action).toBe('secure.submit');
    expect(Object.keys(job.action.context)).toEqual(['sealed']);
    const stored = JSON.stringify(queued);
    for (const v of [NAME, BIRTH, PHONE]) expect(stored).not.toContain(v);
    // not in the surface data model either
    expect(JSON.stringify(store.dataModel('gov') ?? null)).not.toMatch(new RegExp(`${NAME}|${BIRTH}|${PHONE}`));
    // and only the key holder can read it back
    expect(await openSealedJson(key, job.action.context.sealed)).toEqual({
      method: 'kakao',
      values: { name: NAME, birthdate: BIRTH, phone: PHONE, carrier: 'SKT' },
    });
    expect(screen.getByText('보냈어요')).toBeTruthy();
  });

  it('shows the form but cannot send when the runtime has no file key', async () => {
    mockRuntime = { ...runtimeWith([], generateKey()), fileKey: null };
    await renderScreen(<SurfaceSlot surfaceIds={['gov']} store={surface()} />);
    expect(screen.getByText('이 기기에서는 보낼 수 없어요')).toBeTruthy();
    await fireEvent.changeText(screen.getByLabelText('이름'), NAME);
    await fireEvent.changeText(screen.getByLabelText('생년월일'), BIRTH);
    await fireEvent.changeText(screen.getByLabelText('휴대폰 번호'), PHONE);
    await fireEvent.press(screen.getByLabelText('SKT'));
    await fireEvent.press(screen.getByLabelText('카카오톡'));
    expect(screen.getByLabelText('보내기').props.accessibilityState.disabled).toBe(true);
  });
});

describe('tool labels', () => {
  it('names the gov document tools', () => {
    expect(toolLabel('gov_doc_guide')).toBe('서류 안내');
    expect(toolLabel('request_identity')).toBe('신원 정보 요청');
    expect(toolLabel('request_captcha')).toBe('보안문자 요청');
    expect(toolLabel('browser_fill_secret')).toBe('입력 중');
  });
});
