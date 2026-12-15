import { screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ActionHandler } from './env.js';
import { agentAction, renderComponent, renderSurface, makeStore, SID } from './test/helpers.js';

describe('actions', () => {
  it('Button raises an agent action with resolved context and the data model payload', async () => {
    const { onAction } = renderComponent(
      { component: 'Button', label: '보내기', action: agentAction('agent.send', { q: { path: '/form/q' }, fixed: 'x' }) },
      [],
      { form: { q: '날씨' } },
    );
    await userEvent.click(screen.getByRole('button', { name: '보내기' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    const [action, event] = onAction.mock.calls[0]!;
    expect(action.event.name).toBe('agent.send');
    expect(event.surfaceId).toBe(SID);
    expect(event.componentId).toBe('root');
    expect(event.classification).toEqual({ target: 'agent', jobKind: 'chat' });
    expect(event.context).toEqual({ q: '날씨', fixed: 'x' });
    expect(event.agentPayload).toEqual({
      action: 'agent.send',
      surfaceId: SID,
      context: { q: '날씨', fixed: 'x', dataModel: { form: { q: '날씨' } } },
    });
  });

  it('classifies local actions and gives them no agent payload', async () => {
    const { onAction } = renderComponent({
      component: 'Button',
      label: '읽음',
      action: agentAction('bookmark.markRead', { bookmarkId: 'b1' }),
    });
    await userEvent.click(screen.getByRole('button', { name: '읽음' }));
    const [, event] = onAction.mock.calls[0]!;
    expect(event.classification).toEqual({ target: 'local' });
    expect(event.agentPayload).toBeUndefined();
    expect(event.context).toEqual({ bookmarkId: 'b1' });
  });

  it('classifies memory.forget as an agent memory_delete job', async () => {
    const { onAction } = renderComponent({ component: 'Button', label: '잊기', action: agentAction('memory.forget', { pagePath: 'a.md' }) });
    await userEvent.click(screen.getByRole('button', { name: '잊기' }));
    expect(onAction.mock.calls[0]![1].classification).toEqual({ target: 'agent', jobKind: 'memory_delete' });
  });

  it('IconButton is labelled and raises its action', async () => {
    const { onAction } = renderComponent({ component: 'IconButton', icon: 'plus', label: '추가', action: agentAction('agent.send') });
    await userEvent.click(screen.getByRole('button', { name: '추가' }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('a rejecting handler is not an unhandled rejection for buttons that do not await it', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (e: unknown) => unhandled.push(e);
    process.on('unhandledRejection', onUnhandled);
    try {
      const onAction = vi.fn<ActionHandler>().mockRejectedValue(new Error('offline'));
      const store = makeStore([{ id: 'root', component: 'Button', label: '눌러', action: agentAction() }]);
      renderSurface(store, { onAction });
      await userEvent.click(screen.getByRole('button', { name: '눌러' }));
      await new Promise((r) => setTimeout(r, 20));
      expect(onAction).toHaveBeenCalledTimes(1);
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('does nothing (and does not throw) without an onAction handler', async () => {
    const store = makeStore([{ id: 'root', component: 'Button', label: '눌러', action: agentAction() }]);
    renderSurface(store, { onAction: undefined });
    await userEvent.click(screen.getByRole('button', { name: '눌러' }));
  });

  it('list item buttons resolve relative bindings against their item', async () => {
    const store = makeStore(
      [
        { id: 'root', component: 'List', items: { path: '/rows' }, template: 'b' },
        { id: 'b', component: 'Button', label: '열기', action: agentAction('open.screen', { screen: { path: 'screen' } }) },
      ],
      { rows: [{ screen: 'todo' }, { screen: 'calendar' }] },
    );
    const { onAction } = renderSurface(store);
    await userEvent.click(screen.getAllByRole('button', { name: '열기' })[1]!);
    expect(onAction.mock.calls[0]![1].context).toEqual({ screen: 'calendar' });
  });

  it('Link and Citation raise open.url when a handler exists, so the shell opens the system browser', async () => {
    const { onAction } = renderComponent({ component: 'Link', text: '열기', url: 'https://example.com/a' });
    await userEvent.click(screen.getByRole('link', { name: '열기' }));
    expect(onAction.mock.calls[0]![0].event).toEqual({ name: 'open.url', context: { url: 'https://example.com/a' } });
    expect(onAction.mock.calls[0]![1].classification).toEqual({ target: 'local' });
  });
});

describe('ConfirmAction', () => {
  const confirm = { component: 'ConfirmAction', title: '삭제할까요?', description: '되돌릴 수 없어요', risk: 'high', confirm: '삭제하기', cancel: '그만두기' };

  it('raises nothing until the user clicks, and does not steal focus', () => {
    const { onAction } = renderComponent(confirm);
    expect(onAction).not.toHaveBeenCalled();
    expect(document.body).toHaveFocus();
    expect(screen.getByRole('button', { name: '삭제하기' })).not.toHaveFocus();
  });

  it('shows the danger tone for high risk, warning for medium, info for low', () => {
    const { unmount } = renderComponent(confirm);
    expect(screen.getByRole('group', { name: '삭제할까요?' })).toHaveAttribute('data-tone', 'danger');
    expect(screen.getByText('위험도 높음')).toBeInTheDocument();
    unmount();
    const m = renderComponent({ ...confirm, risk: 'medium' });
    expect(screen.getByRole('group')).toHaveAttribute('data-tone', 'warning');
    m.unmount();
    renderComponent({ ...confirm, risk: 'low' });
    expect(screen.getByRole('group')).toHaveAttribute('data-tone', 'info');
  });

  it('approve requires an explicit click and fires confirm.approve exactly once', async () => {
    const { onAction } = renderComponent(confirm);
    await userEvent.click(screen.getByRole('button', { name: '삭제하기' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    const [action, event] = onAction.mock.calls[0]!;
    expect(action.event.name).toBe('confirm.approve');
    expect(event.classification).toEqual({ target: 'agent', jobKind: 'chat' });
    expect(event.agentPayload?.context).toMatchObject({ componentId: 'root', risk: 'high' });
    expect(screen.getByText('승인했어요')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '삭제하기' })).toBeNull();
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('cancel fires confirm.reject and never approve', async () => {
    const { onAction } = renderComponent(confirm);
    await userEvent.click(screen.getByRole('button', { name: '그만두기' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0]![0].event.name).toBe('confirm.reject');
    expect(screen.getByText('취소했어요')).toBeInTheDocument();
  });

  it('pressing Enter or Escape on the card does not decide', async () => {
    const { onAction } = renderComponent(confirm);
    await userEvent.keyboard('{Enter}{Escape} ');
    expect(onAction).not.toHaveBeenCalled();
  });

  it('is operable with the keyboard (Tab to the button, Enter to click)', async () => {
    const { onAction } = renderComponent(confirm);
    await userEvent.tab();
    expect(screen.getByRole('button', { name: '삭제하기' })).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(onAction.mock.calls[0]![0].event.name).toBe('confirm.approve');
  });

  it('still shows the card when there is no handler to act on', () => {
    const store = makeStore([{ id: 'root', ...confirm } as never]);
    renderSurface(store, { onAction: undefined });
    expect(screen.getByRole('group')).toBeInTheDocument();
  });
});
