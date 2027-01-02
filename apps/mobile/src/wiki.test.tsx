import { Alert } from 'react-native';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import MemoryScreen from '@/app/memory';
import { renderScreen } from '@/test/utils';
import type { TarryPorts, WikiState } from '@/data/ports';
import type { MutableStore } from '@/data/store';

const memo = 'sources/memo/a3'; // 제주 여행 아이디어: mentions 제주도 and 지수
const jeju = 'topics/제주도';

const wikiStore = (ports: TarryPorts) => ports.wiki.state as MutableStore<WikiState>;

async function openList(options: Parameters<typeof renderScreen>[1] = {}, prepare?: Parameters<typeof renderScreen>[2]) {
  const view = await renderScreen(<MemoryScreen />, options, prepare);
  await fireEvent.press(await screen.findByTestId('wiki-view-list'));
  return view;
}

describe('기억 screen: states', () => {
  it('shows the graph with its counts once the wiki is loaded', async () => {
    const { ports } = await renderScreen(<MemoryScreen />);
    expect(await screen.findByTestId('wiki-graph')).toBeTruthy();
    expect(screen.getByTestId('wiki-counts').props.children).toBe('페이지 25개 · 주제 10개');
    expect(ports.wiki.state.getSnapshot().status).toBe('ready');
    expect(screen.getByTestId('wiki-zoom-in')).toBeTruthy();
    expect(screen.getByTestId('wiki-zoom-out')).toBeTruthy();
    expect(screen.getByTestId('wiki-zoom-fit')).toBeTruthy();
    const legend = within(screen.getByTestId('wiki-legend'));
    for (const k of ['주제', '메모', '메모장', '파일', '대화']) expect(legend.getByText(k)).toBeTruthy();
    // the privacy banner stays
    expect(screen.getByText('기억은 AI를 켠 PC에만 저장되고 서버로 올라가지 않아요')).toBeTruthy();
  });

  it('shows the offline state when the Core is offline', async () => {
    await renderScreen(<MemoryScreen />, { coreOnline: false });
    expect(await screen.findByText('PC가 오프라인이에요')).toBeTruthy();
  });

  it('shows the unavailable state when memory is off on the Core', async () => {
    await renderScreen(<MemoryScreen />, { coreOnline: true }, (p) => {
      (p.core.state.getSnapshot() as { memoryEnabled: boolean }).memoryEnabled = false;
    });
    expect(await screen.findByText('기억 기능을 쓸 수 없어요')).toBeTruthy();
  });

  it('shows the loading state while the graph is on its way', async () => {
    await renderScreen(<MemoryScreen />, { latencyMs: 200 });
    expect(await screen.findByText('PC에서 기억을 찾는 중...')).toBeTruthy();
    expect(await screen.findByTestId('wiki-graph')).toBeTruthy();
  });

  it('shows the error state with a retry', async () => {
    let calls = 0;
    const { ports } = await renderScreen(<MemoryScreen />, {}, (p) => {
      const real = p.wiki.load;
      p.wiki.load = async () => {
        calls += 1;
        if (calls === 1) return (p.wiki.state as MutableStore<WikiState>).set({ status: 'error', nodes: [], edges: [], stats: null, error: '시간이 초과됐어요' });
        return real();
      };
    });
    expect(await screen.findByText('기억을 불러오지 못했어요')).toBeTruthy();
    expect(screen.getByText('시간이 초과됐어요')).toBeTruthy();
    await fireEvent.press(screen.getByTestId('memory-retry'));
    expect(await screen.findByTestId('wiki-graph')).toBeTruthy();
    expect(ports.wiki.state.getSnapshot().status).toBe('ready');
  });

  it('shows an empty state for a wiki with no pages yet', async () => {
    await renderScreen(<MemoryScreen />, { seed: false });
    expect(await screen.findByText('아직 정리된 기억이 없어요')).toBeTruthy();
  });

  it('tells how many pages are still being organized', async () => {
    const { ports } = await renderScreen(<MemoryScreen />);
    await screen.findByTestId('wiki-graph');
    expect(screen.queryByTestId('wiki-sync')).toBeNull();
    await act(async () => {
      const s = wikiStore(ports);
      s.set({ ...s.getSnapshot(), stats: { ...s.getSnapshot().stats!, pending: 3, syncing: true } });
    });
    expect(within(screen.getByTestId('wiki-sync')).getByText('정리 중 · 3개 남음')).toBeTruthy();
    await act(async () => {
      const s = wikiStore(ports);
      s.set({ ...s.getSnapshot(), stats: { ...s.getSnapshot().stats!, pending: 0, syncing: true } });
    });
    expect(within(screen.getByTestId('wiki-sync')).getByText('정리 중')).toBeTruthy();
  });
});

describe('기억 screen: polling', () => {
  afterEach(() => {
    jest.useRealTimers();
    (globalThis as Record<string, unknown>).__mockFocused = true;
  });

  /** Renders, then lets the Core "organize" with a fixed number of pages left; every load answers with the same count. */
  async function startPolling(pendingAfter: (call: number) => number, focused = true) {
    let polls = 0;
    const { ports } = await renderScreen(<MemoryScreen />, {}, (p) => {
      const real = p.wiki.load;
      p.wiki.load = async () => {
        await real();
        if (polls === 0) return void (polls += 1);
        polls += 1;
        const s = p.wiki.state as MutableStore<WikiState>;
        s.set({ ...s.getSnapshot(), stats: { ...s.getSnapshot().stats!, pending: pendingAfter(polls), syncing: true } });
      };
    });
    await screen.findByTestId('wiki-graph');
    jest.useFakeTimers();
    (globalThis as Record<string, unknown>).__mockFocused = focused;
    await act(async () => {
      const s = wikiStore(ports);
      s.set({ ...s.getSnapshot(), stats: { ...s.getSnapshot().stats!, pending: 5, syncing: true } });
    });
    return { ports, polls: () => polls };
  }
  const tick = async () => {
    await act(async () => {
      await jest.advanceTimersByTimeAsync(10_000);
    });
  };

  it('stops polling after three polls without progress', async () => {
    const { polls } = await startPolling(() => 5);
    const start = polls();
    for (let i = 0; i < 6; i++) await tick();
    const settled = polls();
    expect(settled - start).toBeGreaterThanOrEqual(1);
    expect(settled - start).toBeLessThanOrEqual(3);
    for (let i = 0; i < 4; i++) await tick();
    expect(polls()).toBe(settled);
  });

  it('keeps polling while pending goes down', async () => {
    const { polls } = await startPolling((n) => Math.max(1, 20 - n));
    const start = polls();
    for (let i = 0; i < 8; i++) await tick();
    expect(polls() - start).toBe(8);
  });

  it('does not poll while the screen is not focused', async () => {
    const { polls } = await startPolling((n) => 20 - n, false);
    const start = polls();
    for (let i = 0; i < 3; i++) await tick();
    expect(polls() - start).toBe(0);
  });
});

describe('기억 screen: graph', () => {
  it('gives every node a label and a button role once it has a size', async () => {
    await renderScreen(<MemoryScreen />);
    const graph = await screen.findByTestId('wiki-graph');
    await fireEvent(graph, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 600 } } });
    const topic = await screen.findByTestId(`wiki-node-${jeju}`);
    expect(topic.props.accessibilityLabel).toBe('제주도, 주제');
    expect(topic.props.accessibilityRole).toBe('button');
    expect(screen.getByTestId(`wiki-node-${memo}`).props.accessibilityLabel).toBe('제주 여행 아이디어, 메모');
    await fireEvent.press(screen.getByTestId('wiki-zoom-in'));
    await fireEvent.press(screen.getByTestId('wiki-zoom-out'));
    await fireEvent.press(screen.getByTestId('wiki-zoom-fit'));
  });
});

describe('기억 screen: list and pages', () => {
  it('lists the nodes grouped by kind', async () => {
    await openList();
    expect(await screen.findByText('장보기 목록')).toBeTruthy();
    expect(screen.getByText('주제 10')).toBeTruthy();
    expect(screen.getByText('메모 5')).toBeTruthy();
    expect(screen.getByText('메모장 4')).toBeTruthy();
    expect(screen.getByText('파일 3')).toBeTruthy();
    expect(screen.getByText('대화 3')).toBeTruthy();
    expect(screen.getByTestId(`wiki-row-${jeju}`).props.accessibilityLabel).toBe('제주도, 주제 · 장소');
  });

  it('opens a page with its links, and a link moves the selection', async () => {
    await openList();
    await fireEvent.press(await screen.findByTestId(`wiki-row-${memo}`));
    const panel = await screen.findByTestId('wiki-panel');
    expect(within(panel).getByTestId('wiki-panel-title').props.children).toBe('제주 여행 아이디어');
    expect(within(panel).getByText('메모')).toBeTruthy();
    expect(await within(panel).findByTestId(`wiki-links-${jeju}`)).toBeTruthy();
    expect(within(panel).getByTestId('wiki-links-topics/지수')).toBeTruthy();
    // the body is the markdown, without its own title line
    expect(within(panel).getByTestId('wiki-panel-body')).toBeTruthy();
    expect(within(panel).getByText('가고 싶은 곳')).toBeTruthy();
    expect(within(panel).getByText('연결된 페이지')).toBeTruthy();

    await fireEvent.press(within(panel).getByTestId(`wiki-links-${jeju}`));
    await waitFor(() => expect(screen.getByTestId('wiki-panel-title').props.children).toBe('제주도'));
    const topic = screen.getByTestId('wiki-panel');
    expect(await within(topic).findByTestId(`wiki-backlinks-${memo}`)).toBeTruthy();
    expect(within(topic).getByText('이 페이지를 언급한 곳')).toBeTruthy();
    expect(within(topic).getByText('장소')).toBeTruthy();
    // a topic has no text of its own: no body block, and each mention shows its summary
    expect(within(topic).queryByTestId('wiki-panel-body')).toBeNull();
    expect(within(topic).getByText('지수와 숙소는 애월, 렌터카는 3일 빌리기.')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('wiki-panel-close'));
    expect(screen.queryByTestId('wiki-panel')).toBeNull();
  });

  it('shows an error with a retry when the page cannot be fetched', async () => {
    let fail = true;
    await openList({}, (p) => {
      const real = p.wiki.page;
      p.wiki.page = async (id) => (fail ? { ok: false, error: 'PC가 응답하지 않아요' } : real(id));
    });
    await fireEvent.press(await screen.findByTestId(`wiki-row-${memo}`));
    expect(await screen.findByTestId('wiki-panel-error')).toBeTruthy();
    expect(screen.getByText('PC가 응답하지 않아요')).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByTestId('wiki-panel-retry'));
    expect(await screen.findByTestId(`wiki-links-${jeju}`)).toBeTruthy();
  });
});

describe('기억 screen: search', () => {
  it('lists the matches and opens one', async () => {
    await openList();
    await screen.findByText('장보기 목록');
    await fireEvent.changeText(screen.getByTestId('memory-search'), '치과');
    expect(await screen.findByTestId('wiki-hit-topics/강남-치과')).toBeTruthy();
    expect(screen.getByTestId('wiki-hit-sources/memo/a2')).toBeTruthy();
    expect(screen.queryByText('장보기 목록')).toBeNull();
    expect(screen.getByText(/^검색 결과 \d+개$/)).toBeTruthy();
    await fireEvent.press(screen.getByTestId('wiki-hit-sources/memo/a2'));
    await waitFor(() => expect(screen.getByTestId('wiki-panel-title').props.children).toBe('치과 예약'));
  });

  it('says so when nothing matches, and goes back to the list when cleared', async () => {
    await openList();
    await screen.findByText('장보기 목록');
    await fireEvent.changeText(screen.getByTestId('memory-search'), '없는말없는말');
    expect(await screen.findByText('검색 결과가 없어요')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('memory-search'), '');
    expect(await screen.findByText('장보기 목록')).toBeTruthy();
  });

  it('shows the matches above the graph too', async () => {
    await renderScreen(<MemoryScreen />);
    await screen.findByTestId('wiki-graph');
    await fireEvent.changeText(screen.getByTestId('memory-search'), '렌터카');
    expect(await screen.findByTestId('wiki-hit-sources/chat/d1')).toBeTruthy();
    expect(screen.getByTestId('wiki-graph')).toBeTruthy();
  });
});

describe('기억 screen: forget', () => {
  const confirm = async (alert: jest.SpyInstance) => {
    const buttons = alert.mock.calls.at(-1)![2] as Array<{ text: string; onPress?: () => void }>;
    await act(async () => buttons.find((b) => b.text === '잊기')!.onPress!());
  };

  it.each([
    ['sources/chat/d1', '"제주도 렌터카 추천" 대화가 기억에서 지워져요. 지운 뒤에는 태리가 이 대화를 떠올리지 못해요.'],
    [memo, '"제주 여행 아이디어"은(는) 원래 있던 곳에 그대로 남고, 기억에서만 빠져요. 태리는 더 이상 이 내용을 바탕으로 답하지 않아요.'],
    [jeju, '"제주도" 주제가 기억에서 사라져요. 이 주제를 언급한 메모와 대화는 그대로 남아요.'],
  ])('asks first, in words that fit %s', async (id, body) => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const forget = jest.fn(async () => ({ ok: true as const, value: undefined }));
    const { ports } = await openList({}, (p) => {
      p.wiki.forget = forget;
    });
    await fireEvent.press(await screen.findByTestId(`wiki-row-${id}`));
    await fireEvent.press(await screen.findByTestId('wiki-forget'));
    expect(alert).toHaveBeenCalledWith('이 페이지를 잊을까요?', body, expect.any(Array));
    expect(forget).not.toHaveBeenCalled();
    await confirm(alert);
    expect(forget).toHaveBeenCalledWith(id);
    expect(ports.wiki.state.getSnapshot().status).toBe('ready');
    alert.mockRestore();
  });

  it('takes the page out of the graph and shows a toast', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { ports } = await openList();
    await fireEvent.press(await screen.findByTestId(`wiki-row-${memo}`));
    await fireEvent.press(await screen.findByTestId('wiki-forget'));
    await confirm(alert);
    await waitFor(() => expect(ports.wiki.state.getSnapshot().nodes.some((n) => n.id === memo)).toBe(false));
    expect(ports.wiki.state.getSnapshot().edges.some((e) => e.from === memo)).toBe(false);
    expect(ports.wiki.state.getSnapshot().stats?.sources).toBe(14);
    expect(screen.queryByTestId('wiki-panel')).toBeNull();
    expect(screen.queryByTestId(`wiki-row-${memo}`)).toBeNull();
    expect(await screen.findByText('잊었어요')).toBeTruthy();
    alert.mockRestore();
  });
});
