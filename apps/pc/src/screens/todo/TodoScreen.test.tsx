import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockClient } from '../../data/mock/client';
import { renderApp } from '../../test/render';
import { TODO_SORT_KEY } from './TodoScreen';

const ID = (n: number) => `d1000000-0000-4000-8000-00000000000${n}`;
// the seed's open tasks in due-date order (the default sort): washer, report, meeting, words, dentist
const DUE_ORDER = [3, 1, 2, 4, 5].map(ID);

const titles = () => screen.getAllByRole('checkbox').map((c) => c.getAttribute('aria-label')!.replace(/ 완료$/, ''));
const rowsOf = () => Array.from(document.querySelectorAll('.todo-list > li'));
const grips = () => document.querySelectorAll('.todo-grip');

beforeEach(() => {
  // jsdom has no layout: give every row a height so a drag has a stride
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ height: 40, width: 400, top: 0, left: 0, right: 400, bottom: 40, x: 0, y: 0, toJSON: () => ({}) });
});
afterEach(() => vi.restoreAllMocks());

/** `reorder` is swapped in before the first render: the screen takes the port's methods when it renders. */
async function openTodos(reorder?: (ids: string[]) => Promise<void>) {
  const client = createMockClient({ streamDelayMs: 0, signedIn: true, core: 'online', googleConnected: true });
  const real = client.todos.reorder;
  client.todos.reorder = vi.fn(reorder ?? real);
  const r = renderApp({ route: '/todo', client });
  await waitFor(() => expect(grips().length).toBeGreaterThan(0));
  return r;
}

describe('todo reorder on the PC', () => {
  it('shows a grip on not-done rows only', async () => {
    await openTodos();
    expect(grips()).toHaveLength(5);
    const done = rowsOf().find((li) => li.classList.contains('todo-done'))!;
    expect(done.querySelector('.todo-grip')).toBeNull();
    expect(screen.getByRole('button', { name: '분기 보고서 초안 쓰기 순서 바꾸기' })).toBeInTheDocument();
  });

  it('drags a row down with the mouse: calls reorder with the new ids and switches to My order', async () => {
    const { client } = await openTodos();
    const spy = vi.mocked(client.todos.reorder);
    const grip = screen.getByRole('button', { name: '세탁기 돌리고 건조대에 널기 순서 바꾸기' });
    fireEvent.pointerDown(grip, { button: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(grip, { clientY: 45, pointerId: 1 });
    fireEvent.pointerUp(grip, { clientY: 45, pointerId: 1 });
    await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
    expect(spy).toHaveBeenCalledWith([DUE_ORDER[1], DUE_ORDER[0], ...DUE_ORDER.slice(2)]);
    expect(localStorage.getItem(TODO_SORT_KEY)).toBe('manual');
    await waitFor(() => expect(titles().slice(0, 2)).toEqual(['분기 보고서 초안 쓰기', '세탁기 돌리고 건조대에 널기']));
  });

  it('keeps clicking the row working', async () => {
    const { user } = await openTodos();
    await user.click(screen.getByText('치과 예약 전화하기'));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('moves one place with Alt+ArrowDown on the grip', async () => {
    const { user, client } = await openTodos();
    const spy = vi.mocked(client.todos.reorder);
    screen.getByRole('button', { name: '세탁기 돌리고 건조대에 널기 순서 바꾸기' }).focus();
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    await waitFor(() => expect(spy).toHaveBeenCalledWith([DUE_ORDER[1], DUE_ORDER[0], DUE_ORDER[2], DUE_ORDER[3], DUE_ORDER[4]]));
    expect(localStorage.getItem(TODO_SORT_KEY)).toBe('manual');
    // a plain arrow key does nothing
    spy.mockClear();
    await user.keyboard('{ArrowDown}');
    expect(spy).not.toHaveBeenCalled();
  });

  it('does not pull focus back to a grip after a move that could not happen', async () => {
    const { user } = await openTodos();
    screen.getByRole('button', { name: '세탁기 돌리고 건조대에 널기 순서 바꾸기' }).focus();
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}');
    const quick = screen.getByRole('textbox', { name: '할 일 빠르게 추가' });
    await user.click(quick);
    await user.keyboard('abc');
    expect(quick).toHaveFocus();
    expect(quick).toHaveValue('abc');
  });

  it('ends a drag when its task is completed elsewhere', async () => {
    const { client } = await openTodos();
    const grip = screen.getByRole('button', { name: '세탁기 돌리고 건조대에 널기 순서 바꾸기' });
    fireEvent.pointerDown(grip, { button: 0, clientY: 0, pointerId: 1 });
    await waitFor(() => expect(document.querySelector('.todo-list.sorting')).not.toBeNull());
    await act(async () => { await client.todos.setDone(ID(3), true); });
    await waitFor(() => expect(document.querySelector('.todo-list.sorting')).toBeNull());
  });

  it('rolls back and shows an error when the reorder fails', async () => {
    const { user } = await openTodos(() => Promise.reject(new Error('저장하지 못했어요')));
    const before = titles();
    screen.getByRole('button', { name: '세탁기 돌리고 건조대에 널기 순서 바꾸기' }).focus();
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}');
    expect(await screen.findByText('저장하지 못했어요')).toBeInTheDocument();
    await waitFor(() => expect(titles()).toEqual(before));
    expect(localStorage.getItem(TODO_SORT_KEY)).not.toBe('manual');
  });

  it('shows a reorder made elsewhere (a changed sort_order arrives in the store)', async () => {
    const { client } = await openTodos();
    await screen.findByText('치과 예약 전화하기');
    await client.todos.reorder([ID(5), ID(4), ID(3), ID(2), ID(1)]);
    await user_pickManual();
    await waitFor(() => expect(titles().slice(0, 2)).toEqual(['치과 예약 전화하기', '영어 단어 30개 외우기']));
  });
});

async function user_pickManual() {
  fireEvent.click(within(screen.getByRole('radiogroup', { name: '정렬' })).getByRole('radio', { name: '내 순서' }));
}

describe('todo sort option', () => {
  it('offers My order after the other sorts', async () => {
    await openTodos();
    const group = screen.getByRole('radiogroup', { name: '정렬' });
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual(['마감일순', '생성순', '내 순서']);
  });
});
