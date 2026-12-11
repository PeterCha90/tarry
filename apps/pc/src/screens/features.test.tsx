import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { defaultDueDate, defaultDueTime } from '../lib/format';
import { createBrowserNative } from '../native/bridge';
import { renderApp } from '../test/render';

describe('chat', () => {
  it('shows existing messages, sends a message and streams the reply with tool-call summaries', async () => {
    const { user } = renderApp({ route: '/chat' });
    expect(await screen.findByText('이번 주에 해야 할 일 정리해줘')).toBeInTheDocument();
    // the A2UI slot renders for messages with surface ids
    expect(await screen.findByTestId('a2ui-surface-slot')).toHaveTextContent('demo-todo-summary');

    await user.type(screen.getByLabelText('메시지 입력'), '금요일까지 보고서 쓰기 할 일 추가해줘{Enter}');
    expect(await screen.findByText(/할 일을 추가했어요/)).toBeInTheDocument();
    // what the agent did along the way is not listed under the answer
    expect(screen.queryByRole('button', { name: /작업 내역/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/할 일 '.*' 추가/)).not.toBeInTheDocument();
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

describe('보관소 (notes-to-self)', () => {
  it('is pinned at the top of the list, has no delete button and no engine picker, and the agent does not answer', async () => {
    const { user, client } = renderApp({ route: '/chat' });
    await screen.findByText('이번 주 계획 세우기');
    const list = screen.getByRole('complementary', { name: '대화 목록' });
    const items = within(list).getAllByRole('listitem');
    expect(items[0]).toHaveTextContent('보관소');
    expect(within(items[0]!).queryByRole('button', { name: /삭제/ })).not.toBeInTheDocument();
    expect(within(items[1]!).getByRole('button', { name: /삭제/ })).toBeInTheDocument();

    await user.click(within(items[0]!).getByRole('button', { name: /보관소/ }));
    expect(await screen.findByRole('region', { name: '보관소' })).toBeInTheDocument();
    expect(screen.queryByLabelText('엔진 선택')).not.toBeInTheDocument();
    expect(screen.queryByText('무엇을 도와드릴까요?')).not.toBeInTheDocument();

    const notes = client.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    await user.type(screen.getByLabelText('메시지 입력'), '우유 사기{Enter}');
    expect(await screen.findByText('우유 사기')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    const msgs = client.chat.messages(notes.id).getSnapshot().messages;
    expect(msgs.map((m) => m.role)).toEqual(['user']);
  });

  it('shows no offline banner in 보관소 even when the Core is offline', async () => {
    const { user, client } = renderApp({ route: '/chat', mock: { core: 'offline' } });
    expect(await screen.findByText('PC가 오프라인이에요')).toBeInTheDocument();
    const notes = client.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    await user.click(screen.getByRole('button', { name: /보관소/ }));
    await screen.findByRole('region', { name: '보관소' });
    expect(screen.queryByText('PC가 오프라인이에요')).not.toBeInTheDocument();
    expect(notes.kind).toBe('notes');
  });
});

describe('message editing', () => {
  it('edits my chat message in place, marks it 수정됨 and keeps the agent reply', async () => {
    const { user, client } = renderApp({ route: '/chat' });
    await screen.findByText('이번 주에 해야 할 일 정리해줘');
    const convId = client.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!.id;
    const agentBefore = client.chat.messages(convId).getSnapshot().messages.find((m) => m.role === 'agent')!.content;
    await user.click(screen.getAllByRole('button', { name: '메시지 수정' })[0]!);
    const box = screen.getByLabelText('메시지 수정', { selector: 'textarea' });
    await user.clear(box);
    await user.type(box, '이번 주 일정만 정리해줘{Enter}');
    expect(await screen.findByText('이번 주 일정만 정리해줘')).toBeInTheDocument();
    expect(screen.getByText(/수정됨/)).toBeInTheDocument();
    expect(screen.queryByLabelText('메시지 수정', { selector: 'textarea' })).not.toBeInTheDocument();
    const msgs = client.chat.messages(convId).getSnapshot().messages;
    expect(msgs.find((m) => m.role === 'agent')!.content).toBe(agentBefore);
    expect(msgs.find((m) => m.role === 'user')!.edited_at).toBeTruthy();
    // focus goes back to the pencil
    await waitFor(() => expect(screen.getAllByRole('button', { name: '메시지 수정' })[0]).toHaveFocus());
  });

  it('edits a note in 보관소', async () => {
    const { user } = renderApp({ route: '/chat' });
    await screen.findByText('이번 주 계획 세우기');
    await user.click(screen.getByRole('button', { name: /보관소/ }));
    await screen.findByRole('region', { name: '보관소' });
    await user.type(screen.getByLabelText('메시지 입력'), '우유 사기{Enter}');
    await screen.findByText('우유 사기');
    await user.click(screen.getByRole('button', { name: '메시지 수정' }));
    const box = screen.getByLabelText('메시지 수정', { selector: 'textarea' });
    await user.clear(box);
    await user.type(box, '우유와 계란 사기');
    await user.click(screen.getByRole('button', { name: '저장' }));
    expect(await screen.findByText('우유와 계란 사기')).toBeInTheDocument();
    expect(screen.queryByText('우유 사기')).not.toBeInTheDocument();
    expect(screen.getByText(/수정됨/)).toBeInTheDocument();
  });

  it('deletes a note after a confirmation, and offers no delete button in an agent chat', async () => {
    const { user, client } = renderApp({ route: '/chat' });
    await screen.findByText('이번 주에 해야 할 일 정리해줘');
    expect(screen.queryByRole('button', { name: '메모 삭제' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /보관소/ }));
    await screen.findByRole('region', { name: '보관소' });
    await user.type(screen.getByLabelText('메시지 입력'), '우유 사기{Enter}');
    await screen.findByText('우유 사기');
    await user.click(screen.getByRole('button', { name: '메모 삭제' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('메모를 지울까요?')).toBeInTheDocument();
    // cancelling keeps the note
    await user.click(within(dialog).getByRole('button', { name: '취소' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByText('우유 사기')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '메모 삭제' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '삭제' }));
    await waitFor(() => expect(screen.queryByText('우유 사기')).not.toBeInTheDocument());
    const notes = client.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    expect(client.chat.messages(notes.id).getSnapshot().messages.some((m) => m.content === '우유 사기')).toBe(false);
  });

  it('Esc cancels, empty text cannot be saved, Enter in IME composition does not save', async () => {
    const { user } = renderApp({ route: '/chat' });
    await screen.findByText('이번 주에 해야 할 일 정리해줘');
    await user.click(screen.getAllByRole('button', { name: '메시지 수정' })[0]!);
    const box = screen.getByLabelText('메시지 수정', { selector: 'textarea' });
    await user.clear(box);
    expect(screen.getByRole('button', { name: '저장' })).toBeDisabled();
    await user.keyboard('{Enter}');
    expect(screen.getByLabelText('메시지 수정', { selector: 'textarea' })).toBeInTheDocument();
    await user.type(box, '바꿀 말');
    fireEvent.keyDown(box, { key: 'Enter', isComposing: true });
    expect(screen.getByLabelText('메시지 수정', { selector: 'textarea' })).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByLabelText('메시지 수정', { selector: 'textarea' })).not.toBeInTheDocument();
    expect(screen.getByText('이번 주에 해야 할 일 정리해줘')).toBeInTheDocument();
    expect(screen.queryByText(/수정됨/)).not.toBeInTheDocument();
  });

  it('agent messages have no edit button', async () => {
    renderApp({ route: '/chat' });
    await screen.findByText(/이번 주 할 일을 정리했어요/);
    // the seeded chat has one user and one agent message
    expect(screen.getAllByRole('button', { name: '메시지 수정' })).toHaveLength(1);
  });
});

describe('todo', () => {
  it('reorders categories from the grip of a row with the arrow keys, and the tabs follow', async () => {
    const { user, client } = renderApp({ route: '/todo' });
    const names = () => client.todos.getSnapshot().categories.map((c) => c.name);
    const before = names();
    expect(before.length).toBeGreaterThan(1);
    await user.click(await screen.findByRole('button', { name: '카테고리' }));
    const dialog = await screen.findByRole('dialog');
    const grip = (name: string) => within(dialog).getByRole('button', { name: `${name} 순서 바꾸기` });
    // the first row cannot move past the top of the list
    grip(before[0]!).focus();
    await user.keyboard('{ArrowUp}');
    expect(names()).toEqual(before);
    await user.keyboard('{ArrowDown}');
    const after = [before[1]!, before[0]!, ...before.slice(2)];
    await waitFor(() => expect(names()).toEqual(after));
    // the grip that moved keeps the focus, so the next key moves the same row again
    await waitFor(() => expect(grip(before[0]!)).toHaveFocus());
    const shown = within(dialog).getAllByRole('listitem').map((el) => el.textContent ?? '');
    expect(shown.slice(0, 2)).toEqual([after[0], after[1]]);
    const tabs = within(screen.getByRole('tablist', { name: '카테고리' })).getAllByRole('tab').map((el) => el.textContent ?? '');
    expect(tabs.findIndex((x) => x.startsWith(after[0]!))).toBeLessThan(tabs.findIndex((x) => x.startsWith(after[1]!)));
  });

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

  it('remembers the category, sort and hide-done options after the screen is reopened', async () => {
    const first = renderApp({ route: '/todo' });
    const tabs = await screen.findByRole('tablist', { name: '카테고리' });
    await first.user.click(within(tabs).getByRole('tab', { name: /^집안일/ }));
    await first.user.click(screen.getByRole('radio', { name: '생성순' }));
    await first.user.click(screen.getByRole('switch', { name: '완료 숨기기' }));
    first.unmount();
    renderApp({ route: '/todo', keepStorage: true });
    const again = await screen.findByRole('tablist', { name: '카테고리' });
    await waitFor(() => expect(within(again).getByRole('tab', { name: /^집안일/ })).toHaveAttribute('aria-selected', 'true'));
    expect(screen.getByRole('radio', { name: '생성순' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: '완료 숨기기' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByText('분기 보고서 초안 쓰기')).not.toBeInTheDocument();
  });

  it('shows 전체 when the remembered category no longer exists', async () => {
    localStorage.setItem('tarry.pc.todoTab', 'deleted-category');
    renderApp({ route: '/todo', keepStorage: true });
    const tabs = await screen.findByRole('tablist', { name: '카테고리' });
    expect(within(tabs).getByRole('tab', { name: /^전체/ })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('분기 보고서 초안 쓰기')).toBeInTheDocument();
  });

  it('saves a memo from the edit dialog, pre-fills it, and clears it to null', async () => {
    const { user, client } = renderApp({ route: '/todo' });
    const title = '치과 예약 전화하기';
    const memoOf = () => client.todos.getSnapshot().todos.find((t) => t.title === title)?.memo ?? null;
    await user.click(await screen.findByText(title));
    await user.type(within(await screen.findByRole('dialog')).getByLabelText('메모'), '  첫 줄\n둘째 줄  ');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(memoOf()).toBe('첫 줄\n둘째 줄'));

    await user.click(await screen.findByText(title));
    const box = within(await screen.findByRole('dialog')).getByLabelText('메모');
    expect(box).toHaveValue('첫 줄\n둘째 줄');
    await user.clear(box);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(memoOf()).toBeNull());
  });

  it('shows only the first memo line under the title, and nothing for a to-do without a memo', async () => {
    const { client } = renderApp({ route: '/todo' });
    await screen.findByText('치과 예약 전화하기');
    const [a, b] = client.todos.getSnapshot().todos;
    await client.todos.update(a!.id, { memo: '첫 줄\n둘째 줄' });
    expect(await screen.findByText('첫 줄')).toHaveClass('todo-memo');
    expect(screen.queryByText(/둘째 줄/)).not.toBeInTheDocument();
    expect(document.querySelectorAll('.todo-memo')).toHaveLength(1);
    void b;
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
    // date and time are separate fields; picking the date alone fills in a time
    fireEvent.change(within(dialog).getByLabelText('마감일'), { target: { value: `${soon.getFullYear()}-${pad(soon.getMonth() + 1)}-${pad(soon.getDate())}` } });
    expect(within(dialog).getByLabelText('마감 시간')).toHaveValue(defaultDueTime());
    fireEvent.change(within(dialog).getByLabelText('마감 시간'), { target: { value: `${pad(soon.getHours())}:${pad(soon.getMinutes())}` } });
    // default 2h reminder is already past: the editor flags it
    expect(await within(dialog).findByText(/이미 지난 알림은 건너뛰어요/)).toBeInTheDocument();
    // the footer's 추가 button is the last one in the dialog
    await user.click(within(dialog).getAllByRole('button', { name: '추가' }).at(-1)!);
    expect(await screen.findByText(/뒤 마감이에요/)).toBeInTheDocument();
  });

  it('todo due: a time alone picks the day, clearing empties both, and half a due is not saved', async () => {
    const { user } = renderApp({ route: '/todo' });
    await user.click(await screen.findByRole('button', { name: '새 할 일' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('제목'), '반쪽 마감');
    const date = within(dialog).getByLabelText('마감일');
    const time = within(dialog).getByLabelText('마감 시간');
    fireEvent.change(time, { target: { value: '09:30' } });
    expect(date).toHaveValue(defaultDueDate('09:30'));
    await user.click(within(dialog).getByRole('button', { name: '마감 지우기' }));
    expect(date).toHaveValue('');
    expect(time).toHaveValue('');
    // a date whose time was then emptied is half a due: saving stops and says so
    fireEvent.change(date, { target: { value: '2031-05-06' } });
    fireEvent.change(time, { target: { value: '' } });
    await user.click(within(dialog).getAllByRole('button', { name: '추가' }).at(-1)!);
    expect(await within(dialog).findByText('마감일과 시간을 모두 정해 주세요')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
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

  it('sets a category straight from the row dropdown, without opening the editor', async () => {
    const { user, client } = renderApp({ route: '/todo' });
    const select = await screen.findByLabelText('치과 예약 전화하기 카테고리');
    expect(select).toHaveValue('');
    const home = client.todos.getSnapshot().categories.find((c) => c.name === '집안일')!;
    await user.selectOptions(select, home.id);
    await waitFor(() => expect(client.todos.getSnapshot().todos.find((t) => t.title === '치과 예약 전화하기')?.category_id).toBe(home.id));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // back to 분류 없음
    await user.selectOptions(screen.getByLabelText('치과 예약 전화하기 카테고리'), '');
    await waitFor(() => expect(client.todos.getSnapshot().todos.find((t) => t.title === '치과 예약 전화하기')?.category_id).toBeNull());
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

  it('remembers the category and read filter after the screen is reopened', async () => {
    const first = renderApp({ route: '/bookmark' });
    expect(await screen.findByText('React 블로그')).toBeInTheDocument();
    await first.user.click(within(screen.getByRole('tablist', { name: '북마크 카테고리' })).getByRole('tab', { name: /^디자인/ }));
    await first.user.click(screen.getByRole('radio', { name: '안 읽음' }));
    first.unmount();
    renderApp({ route: '/bookmark', keepStorage: true });
    const again = await screen.findByRole('tablist', { name: '북마크 카테고리' });
    await waitFor(() => expect(within(again).getByRole('tab', { name: /^디자인/ })).toHaveAttribute('aria-selected', 'true'));
    expect(screen.getByRole('radio', { name: '안 읽음' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByText('React 블로그')).not.toBeInTheDocument();
  });

  it('saves a pasted link', async () => {
    const { user, client } = renderApp({ route: '/bookmark' });
    await user.type(await screen.findByLabelText('링크 추가'), 'example.org/post{Enter}');
    await waitFor(() => expect(client.bookmarks.getSnapshot().bookmarks[0]?.url).toBe('https://example.org/post'));
    expect(await screen.findByText('북마크에 저장했어요')).toBeInTheDocument();
  });

  it('the link field has a save button that wakes up once something is typed', async () => {
    const { user, client } = renderApp({ route: '/bookmark' });
    const save = await screen.findByRole('button', { name: '링크 저장' });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText('링크 추가'), 'example.org/button');
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() => expect(client.bookmarks.getSnapshot().bookmarks[0]?.url).toBe('https://example.org/button'));
  });

  it('a card opens its link in the system browser, from the picture and from the title', async () => {
    const opened: string[] = [];
    const native = { ...createBrowserNative(), openExternal: async (url: string) => void opened.push(url) };
    const { user, client } = renderApp({ route: '/bookmark', native });
    const title = await screen.findByText('React 블로그');
    const url = client.bookmarks.getSnapshot().bookmarks.find((b) => b.title === 'React 블로그')!.url;
    await user.click(title);
    await user.click(screen.getByRole('link', { name: 'React 블로그 열기' }));
    expect(opened).toEqual([url, url]);
  });

  it('copies just the link of a card', async () => {
    const { user, client } = renderApp({ route: '/bookmark' });
    await screen.findByText('React 블로그');
    const first = client.bookmarks.getSnapshot().bookmarks.find((b) => b.title === (screen.getAllByRole('heading', { level: 3 })[0]!.textContent ?? ''))!;
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await user.click(screen.getAllByRole('button', { name: '링크 복사' })[0]!);
    expect(writeText).toHaveBeenCalledWith(first.url);
    expect(await screen.findByText('링크를 복사했어요')).toBeInTheDocument();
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

  it('remembers the chosen view after the calendar is reopened', async () => {
    const first = renderApp({ route: '/calendar' });
    await first.user.click(await screen.findByRole('radio', { name: '주' }));
    expect(localStorage.getItem('tarry.pc.calendarView')).toBe('week');
    first.unmount();
    renderApp({ route: '/calendar', keepStorage: true });
    expect(await screen.findByRole('grid', { name: '주간 일정' })).toBeInTheDocument();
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

  it('saves an all-day event as its dates (00:00 UTC, end exclusive) and reopens it on the same dates', async () => {
    const { user, client } = renderApp({ route: '/calendar' });
    await user.click(await screen.findByRole('button', { name: '새 일정' }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText('제목'), '엄마 생신');
    await user.click(within(dialog).getByRole('switch', { name: '종일' }));
    const startField = within(dialog).getByLabelText('시작');
    expect(startField).toHaveAttribute('type', 'date');
    await user.clear(startField);
    await user.type(startField, '2026-12-07');
    const endField = within(dialog).getByLabelText('끝');
    await user.clear(endField);
    await user.type(endField, '2026-12-08');
    await user.click(within(dialog).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(client.calendar.getSnapshot().events.some((e) => e.title === '엄마 생신')).toBe(true));
    const ev = client.calendar.getSnapshot().events.find((e) => e.title === '엄마 생신')!;
    expect(ev).toMatchObject({ all_day: true, start_at: '2026-12-07T00:00:00.000Z', end_at: '2026-12-09T00:00:00.000Z' });
  });
});

describe('google calendars', () => {
  const WORK = 'work@group.calendar.google.com';

  it('hides a calendar\'s events after toggling it off in Settings, and brings them back', async () => {
    const { user, client } = renderApp({ route: '/settings' });
    expect(client.calendar.getSnapshot().events.some((e) => e.title === '디자인 싱크')).toBe(true);
    const sw = await screen.findByRole('switch', { name: '회사' });
    expect(sw).toHaveAttribute('aria-checked', 'true');
    await user.click(sw);
    await waitFor(() => expect(screen.getByRole('switch', { name: '회사' })).toHaveAttribute('aria-checked', 'false'));
    expect(client.calendar.getSnapshot().events.some((e) => e.calendar_id === WORK)).toBe(false);
    await user.click(screen.getByRole('switch', { name: '회사' }));
    await waitFor(() => expect(client.calendar.getSnapshot().events.some((e) => e.calendar_id === WORK)).toBe(true));
  });

  it('hides a calendar right from the Calendar toolbar (view only, instant)', async () => {
    const { user, client } = renderApp({ route: '/calendar' });
    const holidayCal = () => client.calendar.getSnapshot().calendars.find((c) => c.summary === '대한민국의 휴일')!;
    expect(await screen.findByText('크리스마스')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '캘린더' }));
    const panel = screen.getByRole('group', { name: '보이는 캘린더' });
    await user.click(within(panel).getByRole('checkbox', { name: '대한민국의 휴일' }));
    expect(screen.queryByText('크리스마스')).not.toBeInTheDocument();
    expect(holidayCal()).toMatchObject({ hidden: true, selected: true }); // still synced
    expect(client.calendar.getSnapshot().events.some((e) => e.title === '크리스마스')).toBe(true);
    expect(screen.getByRole('button', { name: '캘린더 · 1개 숨김' })).toBeInTheDocument();
    await user.click(within(panel).getByRole('checkbox', { name: '대한민국의 휴일' }));
    expect(screen.getByText('크리스마스')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('group', { name: '보이는 캘린더' })).not.toBeInTheDocument();
  });

  it('hides the person\'s own calendar from the toolbar too (view only, still synced)', async () => {
    const { user, client } = renderApp({ route: '/calendar' });
    const mine = () => client.calendar.getSnapshot().calendars.find((c) => c.is_primary)!;
    expect(await screen.findByText('팀 스탠드업')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '캘린더' }));
    const panel = screen.getByRole('group', { name: '보이는 캘린더' });
    const box = within(panel).getByRole('checkbox', { name: '내 캘린더' });
    expect(box).toBeEnabled();
    await user.click(box);
    expect(screen.queryByText('팀 스탠드업')).not.toBeInTheDocument();
    expect(screen.getByText('크리스마스')).toBeInTheDocument(); // other calendars stay
    expect(mine()).toMatchObject({ hidden: true, selected: true });
    expect(client.calendar.getSnapshot().events.some((e) => e.title === '팀 스탠드업')).toBe(true);
    expect(screen.getByRole('button', { name: '캘린더 · 1개 숨김' })).toBeInTheDocument();
    await user.click(within(panel).getByRole('checkbox', { name: '내 캘린더' }));
    expect(screen.getByText('팀 스탠드업')).toBeInTheDocument();
    expect(mine().hidden).toBe(false);
  });

  it('lists calendars with a read-only tag and syncs on demand', async () => {
    const { user } = renderApp({ route: '/settings' });
    expect(await screen.findByRole('switch', { name: '대한민국의 휴일' })).toBeInTheDocument();
    expect(screen.getAllByText('읽기 전용')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: '지금 동기화' }));
    expect(await screen.findByText('동기화했어요')).toBeInTheDocument();
  });

  it('shows the calendar list empty state when Google is not connected', async () => {
    renderApp({ route: '/settings', mock: { googleConnected: false } });
    expect(await screen.findByText(/Calendar 탭에서 연결하면/)).toBeInTheDocument();
  });

  it('opens an event of a read-only calendar without save or delete', async () => {
    const { user } = renderApp({ route: '/calendar' });
    await user.click(await screen.findByRole('button', { name: /크리스마스/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('읽기 전용 캘린더라 태리에서 바꿀 수 없어요')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: '저장' })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: '삭제' })).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText('제목')).toBeDisabled();
  });

  it('keeps writable events editable (work calendar)', async () => {
    const { user } = renderApp({ route: '/calendar' });
    await user.click(await screen.findByRole('button', { name: /디자인 싱크/ }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: '저장' })).toBeInTheDocument();
  });

  it('creates a new event in the chosen calendar (default primary)', async () => {
    const { user, client } = renderApp({ route: '/calendar' });
    await user.click(await screen.findByRole('button', { name: '새 일정' }));
    let dialog = await screen.findByRole('dialog');
    const select = within(dialog).getByLabelText('캘린더');
    expect(select).toHaveValue('primary');
    // read-only calendars are not offered
    expect(within(select).queryByRole('option', { name: '대한민국의 휴일' })).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('제목'), '내 일정');
    await user.click(within(dialog).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(client.calendar.getSnapshot().events.find((e) => e.title === '내 일정')?.calendar_id).toBe('primary'));

    await user.click(await screen.findByRole('button', { name: '새 일정' }));
    dialog = await screen.findByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('캘린더'), WORK);
    await user.type(within(dialog).getByLabelText('제목'), '회사 일정');
    await user.click(within(dialog).getByRole('button', { name: '저장' }));
    await waitFor(() => expect(client.calendar.getSnapshot().events.find((e) => e.title === '회사 일정')?.calendar_id).toBe(WORK));
  });

  it('keeps Tarry-only events while the own calendar is off, and brings Google ones back when it is on', async () => {
    const { user, client } = renderApp({ route: '/calendar' });
    expect(await screen.findByText('팀 스탠드업')).toBeInTheDocument();
    await client.calendar.setCalendarSelected('primary', false);
    await waitFor(() => expect(screen.queryByText('팀 스탠드업')).not.toBeInTheDocument());
    await user.click(await screen.findByRole('button', { name: '새 일정' }));
    const dialog = await screen.findByRole('dialog');
    const select = within(dialog).getByLabelText('캘린더');
    expect(select).toHaveValue('primary');
    expect(within(select).getByRole('option', { name: 'Tarry에만 저장' })).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText('제목'), '나만 보는 일정');
    await user.click(within(dialog).getByRole('button', { name: '저장' }));
    expect(await screen.findByText('나만 보는 일정')).toBeInTheDocument();
    expect(client.calendar.getSnapshot().events.find((e) => e.title === '나만 보는 일정')?.google_event_id).toBeNull();
    await client.calendar.setCalendarSelected('primary', true);
    expect(await screen.findByText('팀 스탠드업')).toBeInTheDocument();
    expect(screen.getByText('나만 보는 일정')).toBeInTheDocument();
  });

  it('asks to reconnect Google when the calendar-list permission is missing', async () => {
    const { client } = renderApp({ route: '/calendar', mock: { canListCalendars: false } });
    expect(await screen.findByText('다른 Google 캘린더도 가져오려면 다시 연결해 주세요')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '다시 연결' })).toBeInTheDocument();
    expect(client.calendar.getSnapshot().events.every((e) => e.calendar_id === 'primary')).toBe(true);
  });

  it('does not show the reconnect banner when calendars can be listed', async () => {
    renderApp({ route: '/calendar' });
    await screen.findByRole('grid', { name: '월간 일정' });
    expect(screen.queryByText('다른 Google 캘린더도 가져오려면 다시 연결해 주세요')).not.toBeInTheDocument();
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

  it('shows what each memory is: a readable title, its kind and when it was saved', async () => {
    renderApp({ route: '/memory' });
    const title = await screen.findByText('내일 오전 일정 알려줘');
    const card = title.closest('li') as HTMLElement;
    expect(card).toHaveTextContent('내일 오전에는 팀 회의가 10시에 있어요');
    expect(within(card).getByText('대화')).toBeInTheDocument();
    expect(within(card).queryByText('내가 알려준 것')).not.toBeInTheDocument();
    expect(card.querySelector('time')?.textContent).toMatch(/^(오늘|어제) 오[전후] \d{1,2}:\d{2}$/);
    // a workspace project is named, the chat's own project is not
    const repo = (await screen.findByText('tarry 저장소 작업 메모')).closest('li') as HTMLElement;
    expect(within(repo).getByText('tarry')).toBeInTheDocument();
    expect(within(repo).getByText('도구 결과')).toBeInTheDocument();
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
