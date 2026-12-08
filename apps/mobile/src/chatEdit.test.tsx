import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import ChatTab from '@/app/(tabs)/index';
import { setActiveConversation } from '@/state/app';
import { renderScreen } from '@/test/utils';

async function sendAndOpenMenu(text: string) {
  await fireEvent.changeText(screen.getByTestId('composer-input'), text);
  await fireEvent.press(screen.getByTestId('send-button'));
  const bubbles = await screen.findAllByTestId('bubble-user');
  expect(within(bubbles[0]!).getByText(text)).toBeTruthy();
  return bubbles[0]!;
}

describe('editing own messages', () => {
  it('edits a chat message, shows 수정됨 and keeps the agent reply', async () => {
    await renderScreen(<ChatTab />);
    const bubble = await sendAndOpenMenu('금요일까지 보고서 쓰기');
    await screen.findByTestId('work-steps-toggle');
    const agentBefore = screen.getAllByTestId('bubble-agent').length;
    expect(bubble.props.accessibilityHint).toBe('길게 눌러 수정');
    expect(screen.queryByText('수정됨')).toBeNull();

    await fireEvent(bubble, 'longPress');
    await fireEvent.press(await screen.findByTestId('message-menu-edit'));
    const input = await screen.findByTestId('message-edit-input');
    expect(input.props.value).toBe('금요일까지 보고서 쓰기');
    await fireEvent.changeText(input, '목요일까지 보고서 쓰기');
    await fireEvent.press(screen.getByTestId('message-edit-save'));

    expect(await screen.findByText('수정됨')).toBeTruthy();
    expect(within(screen.getAllByTestId('bubble-user')[0]!).getByText('목요일까지 보고서 쓰기')).toBeTruthy();
    expect(screen.getAllByTestId('bubble-agent').length).toBe(agentBefore);
  });

  it('cancel leaves the text, and an empty draft disables 저장', async () => {
    await renderScreen(<ChatTab />);
    const bubble = await sendAndOpenMenu('원래 내용');
    await fireEvent(bubble, 'longPress');
    await fireEvent.press(await screen.findByTestId('message-menu-edit'));
    const input = await screen.findByTestId('message-edit-input');
    await fireEvent.changeText(input, '   ');
    expect(screen.getByTestId('message-edit-save').props.accessibilityState?.disabled).toBe(true);
    await fireEvent.changeText(input, '바뀐 내용');
    await fireEvent.press(screen.getByTestId('message-edit-cancel'));
    await waitFor(() => expect(screen.queryByTestId('message-edit-input')).toBeNull());
    expect(within(screen.getAllByTestId('bubble-user')[0]!).getByText('원래 내용')).toBeTruthy();
    expect(screen.queryByText('수정됨')).toBeNull();
  });

  it('agent bubbles offer no edit', async () => {
    await renderScreen(<ChatTab />);
    const agent = (await screen.findAllByTestId('bubble-agent'))[0]!;
    expect(agent.props.accessibilityHint).toBeUndefined();
    await fireEvent(agent, 'longPress');
    expect(screen.queryByTestId('message-menu-edit')).toBeNull();
  });

  it('edits a note in 메모장', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    const notes = ports.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    await act(async () => setActiveConversation(notes.id));
    const bubble = await sendAndOpenMenu('우유 사기');
    await fireEvent(bubble, 'longPress');
    await fireEvent.press(await screen.findByTestId('message-menu-edit'));
    await fireEvent.changeText(await screen.findByTestId('message-edit-input'), '우유와 계란 사기');
    await fireEvent.press(screen.getByTestId('message-edit-save'));
    expect(await screen.findByText('수정됨')).toBeTruthy();
    expect(within(screen.getAllByTestId('bubble-user')[0]!).getByText('우유와 계란 사기')).toBeTruthy();
  });
  it('메모장: a file-only note has no bubble, and long press deletes the file', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    const notes = ports.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    await act(async () => setActiveConversation(notes.id));
    const fileOnly = await screen.findByTestId('files-only');
    const card = within(fileOnly).getByLabelText(/3대 천사견/);
    await fireEvent(card, 'longPress');
    await fireEvent.press(await screen.findByTestId('file-menu-delete'));
    expect(await screen.findByText('파일을 삭제했어요')).toBeTruthy();
    expect(screen.queryByTestId('files-only')).toBeNull();
    // a note with text keeps its bubble when its file is deleted
    expect(ports.chat.messages(notes.id).getSnapshot().some((m) => m.content === '견적서 받아둔 거' && m.attachments.length === 1)).toBe(true);
  });
});
