import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '../test/render';

describe('chat', () => {
  it('shows existing messages, sends a message and streams the reply with tool-call summaries', async () => {
    const { user } = renderApp({ route: '/chat' });
    expect(await screen.findByText('이번 주에 해야 할 일 정리해줘')).toBeInTheDocument();
    // the A2UI slot renders for messages with surface ids
    expect(await screen.findByTestId('a2ui-surface-slot')).toHaveTextContent('demo-todo-summary');

    await user.type(screen.getByLabelText('메시지 입력'), '금요일까지 보고서 쓰기 할 일 추가해줘{Enter}');
    // work steps are tucked into a collapsed accordion under the answer
    await waitFor(() => expect(screen.getAllByRole('button', { name: /작업 내역 \d+개/ }).length).toBeGreaterThan(1));
    const toggle = screen.getAllByRole('button', { name: /작업 내역 \d+개/ }).at(-1)!;
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/할 일 '.*' 추가/)).not.toBeInTheDocument();
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByText(/할 일 '.*' 추가/)).toBeInTheDocument();
    expect(await screen.findByText(/할 일을 추가했어요/)).toBeInTheDocument();
  });

  it('Enter during Korean IME composition does not send; Shift+Enter keeps a newline', async () => {
    const { user, client } = renderApp({ route: '/chat' });
    const input = (await screen.findByLabelText('메시지 입력')) as HTMLTextAreaElement;
    await user.type(input, '안녕');
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(input.value).toBe('안녕');
    await user.type(input, '{Shift>}{Enter}{/Shift}둘째줄');
    expect(input.value).toBe('안녕\n둘째줄');
    const convId = client.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!.id;
    const before = client.chat.messages(convId).getSnapshot().messages.length;
    await user.keyboard('{Enter}');
    await waitFor(() => expect(client.chat.messages(convId).getSnapshot().messages.length).toBeGreaterThan(before));
  });

  it('shows "PC가 오프라인이에요" with the queue note when the Core is offline', async () => {
    const { user } = renderApp({ route: '/chat', mock: { core: 'offline' } });
    expect(await screen.findByText('PC가 오프라인이에요')).toBeInTheDocument();
    expect(screen.getAllByRole('status', { name: 'Core 오프라인' }).length).toBeGreaterThan(0);
    await user.type(screen.getByLabelText('메시지 입력'), '내일 회의 일정 잡아줘{Enter}');
    expect(await screen.findByText(/대기 중인 요청 1건/)).toBeInTheDocument();
  });

  it('the engine picker (now in Settings) lists detected engines and changes the engine', async () => {
    const { user, client } = renderApp({ route: '/settings' });
    const select = await screen.findByLabelText('AI 엔진', { selector: 'select' });
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Claude Code', 'Codex']);
    await user.selectOptions(select, 'codex');
    expect(client.core.getSnapshot().engine).toBe('codex');
  });

  it('attaching a file shows a chip, and oversized files are rejected', async () => {
    const { user } = renderApp({ route: '/chat' });
    const input = (await screen.findByTestId('attach-input')) as HTMLInputElement;
    await user.upload(input, new File(['hello'], 'notes.txt', { type: 'text/plain' }));
    expect(await screen.findByText('notes.txt')).toBeInTheDocument();
    const big = new File(['x'], 'big.bin');
    Object.defineProperty(big, 'size', { value: 101 * 1024 * 1024 });
    await user.upload(input, big);
    expect(await screen.findByText(/100MB를 넘어서/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'notes.txt 첨부 취소' }));
    expect(screen.queryByText('notes.txt')).not.toBeInTheDocument();
  });

  it('creates and deletes conversations', async () => {
    const { user, client } = renderApp({ route: '/chat' });
    await screen.findByText('이번 주 계획 세우기');
    const n = client.chat.conversations.getSnapshot().length;
    await user.click(screen.getByRole('button', { name: '새 대화' }));
    await waitFor(() => expect(client.chat.conversations.getSnapshot()).toHaveLength(n + 1));
    await user.click(screen.getByRole('button', { name: '이번 주 계획 세우기 삭제' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '삭제' }));
    await waitFor(() => expect(client.chat.conversations.getSnapshot()).toHaveLength(n));
  });
});

describe('메모장 (notes-to-self)', () => {
  it('is pinned at the top of the list, has no delete button and no engine picker, and the agent does not answer', async () => {
    const { user, client } = renderApp({ route: '/chat' });
    await screen.findByText('이번 주 계획 세우기');
    const list = screen.getByRole('complementary', { name: '대화 목록' });
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('메모장');
    expect(within(items[0]!).queryByRole('button', { name: /삭제/ })).not.toBeInTheDocument();
    expect(within(items[1]!).getByRole('button', { name: /삭제/ })).toBeInTheDocument();

    await user.click(within(items[0]!).getByRole('button', { name: /메모장/ }));
    expect(await screen.findByText('나만 보는 메모장이에요. 태리는 여기서 답하지 않아요.')).toBeInTheDocument();
    expect(screen.queryByLabelText('엔진 선택')).not.toBeInTheDocument();
    expect(screen.queryByText('무엇을 도와드릴까요?')).not.toBeInTheDocument();

    const notes = client.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    await user.type(screen.getByLabelText('메시지 입력'), '우유 사기{Enter}');
    expect(await screen.findByText('우유 사기')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    const msgs = client.chat.messages(notes.id).getSnapshot().messages;
    expect(msgs.map((m) => m.role)).toEqual(['user']);
  });

  it('shows no offline banner in 메모장 even when the Core is offline', async () => {
    const { user, client } = renderApp({ route: '/chat', mock: { core: 'offline' } });
    expect(await screen.findByText('PC가 오프라인이에요')).toBeInTheDocument();
    const notes = client.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    await user.click(screen.getByRole('button', { name: /메모장/ }));
    await screen.findByText('나만 보는 메모장이에요. 태리는 여기서 답하지 않아요.');
    expect(screen.queryByText('PC가 오프라인이에요')).not.toBeInTheDocument();
    expect(notes.kind).toBe('notes');
  });
});

describe('todo', () => {
  it('has a "전체" tab plus category tabs and filters by tab', async () => {
    const { user } = renderApp({ route: '/todo' });
    const tabs = await screen.findByRole('tablist', { name: '카테고리' });
    expect(within(tabs).getByRole('tab', { name: /^전체/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('분기 보고서 초안 쓰기')).toBeInTheDocument();
    expect(screen.getByText('세탁기 돌리고 건조대에 널기')).toBeInTheDocument();
    await user.click(within(tabs).getByRole('tab', { name: /^집안일/ }));
    expect(screen.queryByText('분기 보고서 초안 쓰기')).not.toBeInTheDocument();
    expect(screen.getByText('세탁기 돌리고 건조대에 널기')).toBeInTheDocument();
  });

  it('quick add, complete, hide done and delete', async () => {
    const { user } = renderApp({ route: '/todo' });
    await user.type(await screen.findByLabelText('할 일 빠르게 추가'), '우유 사기{Enter}');
    expect(await screen.findByText('우유 사기')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: '우유 사기 완료' }));
    expect(screen.getByRole('checkbox', { name: '우유 사기 완료' })).toHaveAttribute('aria-checked', 'true');
    await user.click(screen.getByRole('switch', { name: '완료 숨기기' }));
    expect(screen.queryByText('우유 사기')).not.toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: '완료 숨기기' }));
    await user.click(screen.getByRole('button', { name: '우유 사기 삭제' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '삭제' }));
    await waitFor(() => expect(screen.queryByText('우유 사기')).not.toBeInTheDocument());
  });

  it('creating a todo due soon skips past reminders and tells the user how long is left (NOTI-9)', async () => {
    const { user } = renderApp({ route: '/todo' });
    await user.click(await screen.findByRole('button', { name: '새 할 일' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('제목'), '곧 마감');
    const soon = new Date(Date.now() + 60 * 60_000 + 30_000);
    const pad = (n: number) => String(n).padStart(2, '0');
    fireEvent.change(within(dialog).getByLabelText('마감일 (시간 포함)'), {
      target: { value: `${soon.getFullYear()}-${pad(soon.getMonth() + 1)}-${pad(soon.getDate())}T${pad(soon.getHours())}:${pad(soon.getMinutes())}` },
    });
    // default 2h reminder is already past: the editor flags it
    expect(await within(dialog).findByText(/이미 지난 알림은 건너뛰어요/)).toBeInTheDocument();
    // the footer's 추가 button is the last one in the dialog
    await user.click(within(dialog).getAllByRole('button', { name: '추가' }).at(-1)!);
    expect(await screen.findByText(/뒤 마감이에요/)).toBeInTheDocument();
  });

  it('reminders editor: presets, custom interval, max 5 and no duplicates', async () => {
    const { user } = renderApp({ route: '/todo' });
    await user.click(await screen.findByText('분기 보고서 초안 쓰기'));
    const dialog = await screen.findByRole('dialog');
    const list = () => within(dialog).getByRole('list', { name: '설정된 알림' });
    expect(within(list()).getAllByRole('listitem')).toHaveLength(2); // 1일 전 + 2시간 전
    // duplicate
    await user.selectOptions(within(dialog).getByLabelText('알림 시간 선택'), '120');
    await user.click(within(dialog).getAllByRole('button', { name: '추가' })[0]!);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('이미 추가한 알림');
    // custom: 3 days
    await user.type(within(dialog).getByLabelText('직접 입력 숫자'), '3');
    await user.selectOptions(within(dialog).getByLabelText('직접 입력 단위'), 'day');
    await user.click(within(dialog).getAllByRole('button', { name: '추가' })[1]!);
    expect(within(list()).getByText('3일 전')).toBeInTheDocument();
    // fill up to 5
    for (const v of ['10', '30', '60']) {
      await user.selectOptions(within(dialog).getByLabelText('알림 시간 선택'), v);
      await user.click(within(dialog).getAllByRole('button', { name: '추가' })[0]!);
    }
    expect(within(dialog).getByLabelText('알림 개수')).toHaveTextContent('5/5');
    expect(within(dialog).getByLabelText('알림 시간 선택')).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: '3일 전 알림 삭제' }));
    expect(within(dialog).getByLabelText('알림 개수')).toHaveTextContent('4/5');
  });

  it('manages categories', async () => {
    const { user, client } = renderApp({ route: '/todo' });
    await user.click(await screen.findByRole('button', { name: '카테고리' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('새 카테고리 이름'), '운동');
    await user.click(within(dialog).getByRole('button', { name: '추가' }));
    expect(client.todos.getSnapshot().categories.map((c) => c.name)).toContain('운동');
    await user.type(within(dialog).getByLabelText('새 카테고리 이름'), '운동');
    await user.click(within(dialog).getByRole('button', { name: '추가' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('같은 이름');
  });
});

describe('bookmark', () => {
  it('lists cards, filters by category, searches and toggles read', async () => {
    const { user, client } = renderApp({ route: '/bookmark' });
    expect(await screen.findByText('React 블로그')).toBeInTheDocument();
    const tabs = screen.getByRole('tablist', { name: '북마크 카테고리' });
    await user.click(within(tabs).getByRole('tab', { name: /^디자인/ }));
    expect(screen.queryByText('React 블로그')).not.toBeInTheDocument();
    expect(screen.getByText('Figma 블로그')).toBeInTheDocument();
    await user.click(within(tabs).getByRole('tab', { name: /^전체/ }));
    await user.type(screen.getByLabelText('북마크 검색'), 'tauri');
    expect(screen.queryByText('React 블로그')).not.toBeInTheDocument();
    expect(screen.getByText('Tauri 2.0')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '안 읽음으로 표시' }));
    expect(client.bookmarks.getSnapshot().bookmarks.find((b) => b.title === 'Tauri 2.0')?.is_read).toBe(false);
  });

  it('saves a pasted link', async () => {
    const { user, client } = renderApp({ route: '/bookmark' });
    await user.type(await screen.findByLabelText('링크 추가'), 'example.org/post{Enter}');
    await waitFor(() => expect(client.bookmarks.getSnapshot().bookmarks[0]?.url).toBe('https://example.org/post'));
    expect(await screen.findByText('북마크에 저장했어요')).toBeInTheDocument();
  });

  it('merges categories', async () => {
    const { user, client } = renderApp({ route: '/bookmark' });
    await user.click(await screen.findByRole('button', { name: '카테고리' }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getAllByRole('button', { name: '합치기' })[0]!);
    const select = within(dialog).getByLabelText(/합칠 카테고리/);
    await user.selectOptions(select, client.bookmarks.getSnapshot().categories[1]!.id);
    await user.click(within(select.closest('li') as HTMLElement).getByRole('button', { name: '합치기' }));
    expect(client.bookmarks.getSnapshot().categories).toHaveLength(2);
  });
});

describe('calendar', () => {
  it('gates on Google connection (CAL-1) and then shows the month', async () => {
    const { user, client } = renderApp({ route: '/calendar', mock: { googleConnected: false } });
    expect(await screen.findByRole('heading', { name: 'Google 계정을 연결해 주세요' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Google로 연결하기' }));
    expect(await screen.findByRole('grid', { name: '월간 일정' })).toBeInTheDocument();
    expect(client.calendar.getSnapshot().googleConnected).toBe(true);
  });

  it('switches between month, week and day views and navigates', async () => {
    const { user } = renderApp({ route: '/calendar' });
    expect(await screen.findByRole('grid', { name: '월간 일정' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: '주' }));
    expect(screen.getByRole('grid', { name: '주간 일정' })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: '일' }));
    expect(screen.getByRole('grid', { name: '일간 일정' })).toBeInTheDocument();
    const label = screen.getByRole('heading', { level: 2 }).textContent;
    await user.click(screen.getByRole('button', { name: '다음' }));
    expect(screen.getByRole('heading', { level: 2 }).textContent).not.toBe(label);
    await user.click(screen.getByRole('radio', { name: '월' }));
    await user.click(screen.getByRole('button', { name: '이전' }));
    expect(screen.getByRole('heading', { level: 2 }).textContent).toMatch(/월$/);
  });

  it('creates an event with reminders', async () => {
    const { user, client } = renderApp({ route: '/calendar' });
    await user.click(await screen.findByRole('button', { name: '새 일정' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('제목'), '치과 정기검진');
    await user.click(within(dialog).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(client.calendar.getSnapshot().events.some((e) => e.title === '치과 정기검진')).toBe(true));
    const ev = client.calendar.getSnapshot().events.find((e) => e.title === '치과 정기검진')!;
    expect(client.reminders.getSnapshot().reminders.filter((r) => r.target_id === ev.id).map((r) => r.offset_min)).toEqual([120]);
  });
});

describe('memory', () => {
  it('lists, searches and deletes memories', async () => {
    const { user } = renderApp({ route: '/memory' });
    expect(await screen.findByText('아침 회의는 싫어해요')).toBeInTheDocument();
    await user.type(screen.getByLabelText('기억 검색'), '엔진');
    await waitFor(() => expect(screen.queryByText('아침 회의는 싫어해요')).not.toBeInTheDocument());
    expect(screen.getByText('선호하는 엔진')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '선호하는 엔진 삭제' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '지우기' }));
    await waitFor(() => expect(screen.queryByText('선호하는 엔진')).not.toBeInTheDocument());
  });

  it('is read-disabled with an explanation while the Core is offline', async () => {
    renderApp({ route: '/memory', mock: { core: 'offline' } });
    const offline = await screen.findByTestId('memory-offline');
    expect(offline).toHaveTextContent('PC가 오프라인이라 기억을 볼 수 없어요');
    expect(screen.queryByText('아침 회의는 싫어해요')).not.toBeInTheDocument();
  });

  it('recovers when the Core comes back online', async () => {
    const { client } = renderApp({ route: '/memory', mock: { core: 'offline' } });
    await screen.findByTestId('memory-offline');
    client.mockControls?.setCoreOnline(true);
    expect(await screen.findByText('아침 회의는 싫어해요')).toBeInTheDocument();
  });
});
