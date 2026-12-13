import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../../test/render';

const node = (title: string, kind = '주제') => screen.findByRole('button', { name: new RegExp(`^${title}, ${kind}, 연결`) });

describe('기억 screen', () => {
  it('draws the wiki as a graph: a labelled node per page and a line per link', async () => {
    const { container } = renderApp({ route: '/memory' });
    expect(await node('도쿄 여행')).toBeInTheDocument();
    expect(container.querySelectorAll('[data-node]').length).toBeGreaterThanOrEqual(24);
    expect(container.querySelectorAll('line.wg-edge').length).toBeGreaterThan(20);
    expect(screen.getByText(/페이지 \d+개 · 주제 8개/)).toBeInTheDocument();
    // a small graph labels every node
    expect(container.querySelectorAll('.wg-label').length).toBe(container.querySelectorAll('[data-node]').length);
    const legend = screen.getByRole('list', { name: '범례' });
    for (const k of ['주제', '메모', '메모장', '파일', '대화']) expect(within(legend).getByText(k)).toBeInTheDocument();
  });

  it('opens a page with its body, links and backlinks, and moves the selection along a link', async () => {
    const { user, container } = renderApp({ route: '/memory' });
    await user.click(await node('항공권 가격 비교', '메모'));
    const panel = await screen.findByTestId('wiki-panel');
    expect(within(panel).getByRole('heading', { name: '항공권 가격 비교' })).toBeInTheDocument();
    expect(within(panel).getByText('메모')).toBeInTheDocument();
    expect(await within(panel).findByText(/38만 원/)).toBeInTheDocument();
    expect(within(panel).getByText('연결된 페이지')).toBeInTheDocument();
    // the neighbours are labelled and the rest fade back
    expect(container.querySelectorAll('.wg-node.is-dim').length).toBeGreaterThan(10);
    await user.click(within(panel).getByRole('button', { name: /^도쿄 여행/ }));
    await waitFor(() => expect(within(screen.getByTestId('wiki-panel')).getByRole('heading', { name: '도쿄 여행' })).toBeInTheDocument());
    const topic = screen.getByTestId('wiki-panel');
    expect(await within(topic).findByText('이 페이지를 언급한 곳')).toBeInTheDocument();
    expect(within(topic).getByText('프로젝트')).toBeInTheDocument();
    const row = within(topic).getByRole('button', { name: /^도쿄 숙소 후보/ });
    // an empty body leaves the summary once and shows each backlink with its own summary
    expect(within(topic).getAllByText('내년 봄에 가려는 4박 5일 도쿄 여행.')).toHaveLength(1);
    expect(row).toHaveTextContent('시부야와 신주쿠의 숙소 두 곳.');
    expect(topic.querySelector('.wiki-body-md')).toBeNull();
  });

  it('selects with Enter and closes with Escape', async () => {
    const { user } = renderApp({ route: '/memory' });
    (await node('이마트')).focus();
    await user.keyboard('{Enter}');
    expect(await screen.findByTestId('wiki-panel')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('wiki-panel')).not.toBeInTheDocument());
  });

  it('searches, shows the matches as a list and picks one', async () => {
    const { user } = renderApp({ route: '/memory' });
    await node('도쿄 여행');
    await user.type(screen.getByLabelText('기억 검색'), '숙소');
    const results = await screen.findByRole('region', { name: /찾은 기억 \d+개/ });
    expect(within(results).getByRole('button', { name: /도쿄 숙소 후보/ })).toBeInTheDocument();
    expect(within(results).queryByRole('button', { name: /이마트/ })).not.toBeInTheDocument();
    await user.click(within(results).getByRole('button', { name: /도쿄 숙소 추천해 줘/ }));
    expect(within(await screen.findByTestId('wiki-panel')).getByRole('heading', { name: '도쿄 숙소 추천해 줘' })).toBeInTheDocument();
  });

  it('says so when nothing matches', async () => {
    const { user } = renderApp({ route: '/memory' });
    await node('도쿄 여행');
    await user.type(screen.getByLabelText('기억 검색'), 'zzzz');
    expect(await screen.findByText('찾은 기억이 없어요')).toBeInTheDocument();
  });

  it('forgets a page after confirming, with copy for what that means for its kind', async () => {
    const { user, client } = renderApp({ route: '/memory' });
    await user.click(await node('모모 신메뉴', '메모'));
    const panel = await screen.findByTestId('wiki-panel');
    await user.click(within(panel).getByRole('button', { name: '잊기' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('보관소에 그대로 두고, 기억에서만 빼요');
    await user.click(within(dialog).getByRole('button', { name: '잊기' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^모모 신메뉴, 메모/ })).not.toBeInTheDocument());
    expect(screen.queryByTestId('wiki-panel')).not.toBeInTheDocument();
    expect((await client.wiki.graph()).nodes.some((n) => n.title === '모모 신메뉴')).toBe(false);
  });

  it('warns that a conversation is deleted and a topic is removed', async () => {
    const { user } = renderApp({ route: '/memory' });
    await user.click(await node('달리기 루틴 짜기', '대화'));
    await user.click(within(await screen.findByTestId('wiki-panel')).getByRole('button', { name: '잊기' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('대화를 기억에서 지워요');
    await user.click(screen.getByRole('button', { name: '취소' }));
    await user.click(await node('이마트'));
    await user.click(within(await screen.findByTestId('wiki-panel')).getByRole('button', { name: '잊기' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('주제를 기억에서 없애요');
  });

  it('lists the same pages grouped by kind and opens one', async () => {
    const { user } = renderApp({ route: '/memory' });
    await node('도쿄 여행');
    await user.click(screen.getByRole('radio', { name: '목록' }));
    for (const g of ['주제', '메모', '메모장', '파일', '대화']) expect(screen.getByRole('region', { name: g })).toBeInTheDocument();
    await user.click(within(screen.getByRole('region', { name: '파일' })).getByRole('button', { name: /타리 기획서/ }));
    expect(within(await screen.findByTestId('wiki-panel')).getByRole('heading', { name: '타리 기획서.md' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('기억 검색'), '달리기');
    await waitFor(() => expect(screen.queryByRole('region', { name: '파일' })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: /달리기 루틴 짜기/ })).toBeInTheDocument();
  });

  it('shows how much is still being organized', async () => {
    renderApp({ route: '/memory', mock: { wikiPending: 3 } });
    expect(await screen.findByText('정리 중 · 3개 남음')).toBeInTheDocument();
  });

  it('shows no indicator when everything is organized', async () => {
    renderApp({ route: '/memory' });
    await node('도쿄 여행');
    expect(screen.queryByText(/정리 중/)).not.toBeInTheDocument();
  });

  it('explains an empty wiki', async () => {
    renderApp({ route: '/memory', mock: { demo: false } });
    expect(await screen.findByText('아직 정리된 기억이 없어요')).toBeInTheDocument();
    expect(screen.getByText(/보관소와 대화를 읽고/)).toBeInTheDocument();
  });

  it('is read-disabled with an explanation while the Core is offline', async () => {
    renderApp({ route: '/memory', mock: { core: 'offline' } });
    expect(await screen.findByTestId('memory-offline')).toHaveTextContent('PC가 오프라인이라 기억을 볼 수 없어요');
    expect(screen.getByLabelText('기억 검색')).toBeDisabled();
  });

  it('recovers when the Core comes back online', async () => {
    const { client } = renderApp({ route: '/memory', mock: { core: 'offline' } });
    await screen.findByTestId('memory-offline');
    client.mockControls?.setCoreOnline(true);
    expect(await node('도쿄 여행')).toBeInTheDocument();
  });

  it('offers to turn memory on when it is off', async () => {
    const { client, user } = renderApp({ route: '/memory' });
    await node('도쿄 여행');
    await client.core.setMemoryEnabled(false);
    expect(await screen.findByText('기억 기능이 꺼져 있어요')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '기억 켜기' }));
    expect(await node('도쿄 여행')).toBeInTheDocument();
  });

  it('shows an error with a retry when the graph cannot be read', async () => {
    const { user, client } = renderApp({ route: '/memory' });
    await node('도쿄 여행');
    const real = client.wiki.graph;
    let fail = true;
    client.wiki.graph = async () => {
      if (fail) throw new Error('boom');
      return real();
    };
    await user.click(screen.getByRole('button', { name: '새로고침' }));
    expect(await screen.findByText('boom')).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(await node('도쿄 여행')).toBeInTheDocument();
  });

  it('shows an error inside the panel when a page cannot be read', async () => {
    const { user, client } = renderApp({ route: '/memory' });
    await node('도쿄 여행');
    client.wiki.page = async () => {
      throw new Error('nope');
    };
    await user.click(await node('이마트'));
    expect(await screen.findByRole('alert')).toHaveTextContent('nope');
  });

  describe('polling while organizing', () => {
    afterEach(() => vi.useRealTimers());

    const poll = async (ms = 8000) => {
      await act(async () => {
        vi.advanceTimersByTime(ms);
      });
    };

    it('stops re-reading after 3 polls where the backlog did not shrink', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      const { client } = renderApp({ route: '/memory', mock: { wikiPending: 3 } });
      await node('도쿄 여행');
      const real = client.wiki.graph;
      let calls = 0;
      client.wiki.graph = async (...a) => {
        calls += 1;
        return real(...a);
      };
      for (let i = 0; i < 8; i += 1) await poll();
      expect(calls).toBe(3);
    });

    it('does not poll while the window is hidden', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      const { client } = renderApp({ route: '/memory', mock: { wikiPending: 3 } });
      await node('도쿄 여행');
      act(() => void document.dispatchEvent(new Event('visibilitychange')));
      const real = client.wiki.graph;
      let calls = 0;
      client.wiki.graph = async (...a) => {
        calls += 1;
        return real(...a);
      };
      await poll(40000);
      expect(calls).toBe(0);
      hidden.mockReturnValue('visible');
      act(() => void document.dispatchEvent(new Event('visibilitychange')));
      await poll();
      expect(calls).toBe(1);
      hidden.mockRestore();
    });

    it('keeps the same layout and pan/zoom when a poll returns the same pages', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      const { container } = renderApp({ route: '/memory', mock: { wikiPending: 3 } });
      await node('도쿄 여행');
      const world = container.querySelector('.wg-svg > g') as SVGGElement;
      world.setAttribute('transform', 'translate(11 22) scale(2)');
      await poll();
      expect(world.getAttribute('transform')).toBe('translate(11 22) scale(2)');
    });
  });

  it('shows a retry, not a useless Enable, when the Core says the wiki is unavailable though memory is on', async () => {
    const { client, user } = renderApp({ route: '/memory' });
    await node('도쿄 여행');
    client.wiki.graph = async () => {
      throw new Error('memory_unavailable');
    };
    await user.click(screen.getByRole('button', { name: '새로고침' }));
    expect(await screen.findByText('지금은 기억을 열 수 없어요')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '기억 켜기' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeInTheDocument();
  });
});
