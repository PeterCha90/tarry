import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import Conversations from '@/app/conversations';
import { appStateStore } from '@/state/app';
import { getMockRouter, renderScreen } from '@/test/utils';
import type { SearchHit } from '@/data/ports';

beforeEach(() => {
  for (const fn of Object.values(getMockRouter())) fn.mockClear();
});

const type = (text: string) => fireEvent.changeText(screen.getByTestId('conversation-search'), text);

describe('searching messages from the conversation list', () => {
  it('has a labelled field that does not take focus, and a search return key', async () => {
    await renderScreen(<Conversations />);
    const field = screen.getByTestId('conversation-search');
    expect(field.props.accessibilityLabel).toBe('대화 내용 검색');
    expect(field.props.placeholder).toBe('대화 내용 검색');
    expect(field.props.returnKeyType).toBe('search');
    expect(field.props.autoFocus).toBeFalsy();
    expect(screen.queryByTestId('conversation-search-clear')).toBeNull();
  });

  it('shows matching messages with the conversation title instead of the rows, and clearing brings the rows back', async () => {
    await renderScreen(<Conversations />);
    expect(await screen.findByTestId('notes-conversation')).toBeTruthy();
    await type('은행');
    const rows = await screen.findAllByTestId('search-result');
    expect(rows).toHaveLength(1);
    expect(screen.getByText('보관소')).toBeTruthy();
    expect(screen.getByText('나')).toBeTruthy();
    expect(screen.queryByTestId('notes-conversation')).toBeNull();
    // the match is emphasised in its own nested text
    expect(screen.getByText('은행')).toBeTruthy();

    await fireEvent.press(screen.getByTestId('conversation-search-clear'));
    expect(screen.getByTestId('conversation-search').props.value).toBe('');
    expect(await screen.findByTestId('notes-conversation')).toBeTruthy();
    expect(screen.queryByTestId('search-result')).toBeNull();
  });

  it('labels an empty title with the new-conversation label', async () => {
    await renderScreen(<Conversations />);
    await type('태리');
    await screen.findByTestId('search-result');
    expect(screen.getByText('새 대화')).toBeTruthy();
  });

  it('says so when nothing matches', async () => {
    await renderScreen(<Conversations />);
    await type('zzzzqqq');
    expect(await screen.findByText('검색 결과가 없어요')).toBeTruthy();
  });

  it('says so when the search fails', async () => {
    await renderScreen(<Conversations />, {}, (ports) => {
      ports.chat.search = async () => ({ ok: false, error: 'boom' });
    });
    await type('은행');
    expect(await screen.findByTestId('search-failed')).toBeTruthy();
  });

  it('ignores an answer that arrives after a newer keyword was typed', async () => {
    const waiting = new Map<string, (hits: SearchHit[]) => void>();
    const hit = (id: string, text: string): SearchHit => ({ messageId: id, conversationId: 'x', role: 'user', text, createdAt: new Date().toISOString() });
    let convId = '';
    await renderScreen(<Conversations />, {}, (ports) => {
      convId = ports.chat.conversations.getSnapshot().find((c) => c.kind !== 'notes')!.id;
      ports.chat.search = (kw) => new Promise((resolve) => waiting.set(kw, (hits) => resolve({ ok: true, value: hits.map((h) => ({ ...h, conversationId: convId })) })));
    });
    await type('abc');
    await waitFor(() => expect(waiting.has('abc')).toBe(true));
    await type('abcd');
    await waitFor(() => expect(waiting.has('abcd')).toBe(true));
    await act(async () => waiting.get('abcd')!([hit('new', 'the abcd one')]));
    await act(async () => waiting.get('abc')!([hit('old', 'the old abc one')]));
    expect(await screen.findAllByTestId('search-result')).toHaveLength(1);
    expect(screen.queryByText(/old/)).toBeNull();
  });

  it('waits for typing to pause before asking', async () => {
    const calls: string[] = [];
    await renderScreen(<Conversations />, {}, (ports) => {
      const real = ports.chat.search;
      ports.chat.search = (kw) => (calls.push(kw), real(kw));
    });
    await type('은');
    await type('은행');
    await screen.findByTestId('search-result');
    expect(calls).toEqual(['은행']);
  });

  it('tapping a result makes its conversation active, sets the focus target and closes the drawer', async () => {
    const { ports } = await renderScreen(<Conversations />);
    await type('은행');
    await fireEvent.press(await screen.findByTestId('search-result'));
    const notes = ports.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    const msg = ports.chat.messages(notes.id).getSnapshot().find((m) => m.content.includes('은행'))!;
    const s = appStateStore.getSnapshot();
    expect(s.activeConversationId).toBe(notes.id);
    expect(s.focusMessage).toEqual({ conversationId: notes.id, messageId: msg.id, createdAt: msg.createdAt });
    await waitFor(() => expect(getMockRouter().back).toHaveBeenCalledTimes(1));
  });
});
