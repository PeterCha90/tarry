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
    // the reply is finished once it has its copy button (the greeting has the other one)
    await waitFor(() => expect(screen.getAllByTestId('copy-button').length).toBeGreaterThanOrEqual(2));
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

  it('메모장: hiding a file takes it out of the note and keeps it in 저장소', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    const notes = ports.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    await act(async () => setActiveConversation(notes.id));
    const before = ports.chat.messages(notes.id).getSnapshot().find((m) => m.attachments.some((a) => /3대 천사견/.test(a.name)))!;
    const file = before.attachments.find((a) => /3대 천사견/.test(a.name))!;
    expect(ports.storage.state.getSnapshot().files.some((f) => f.transfer_id === file.id)).toBe(false);
    const card = within(await screen.findByTestId('files-only')).getByLabelText(/3대 천사견/);
    await fireEvent(card, 'longPress');
    await fireEvent.press(await screen.findByTestId('file-menu-hide'));
    expect(await screen.findByText(/채팅방에서 숨겼어요/)).toBeTruthy();
    // the file-only note is gone from the notes, and the file sits at the top of the storage
    expect(ports.chat.messages(notes.id).getSnapshot().some((m) => m.id === before.id)).toBe(false);
    const stored = ports.storage.state.getSnapshot().files.find((f) => f.transfer_id === file.id);
    expect(stored).toMatchObject({ file_name: file.name, folder_id: null });
  });

  it('a normal chat offers no hide for its files', async () => {
    await renderScreen(<ChatTab />);
    expect(screen.queryByTestId('file-menu-hide')).toBeNull();
  });
});
