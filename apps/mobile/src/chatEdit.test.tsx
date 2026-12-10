import { Alert } from 'react-native';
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
    // no second sheet: the chat input itself holds the message, under a banner, with a save button for send
    expect(await screen.findByTestId('edit-banner')).toBeTruthy();
    expect(screen.getByText('메시지 수정 중')).toBeTruthy();
    expect(screen.getByText('고쳐도 태리의 답변은 그대로예요.')).toBeTruthy();
    const input = screen.getByTestId('composer-input');
    expect(input.props.value).toBe('금요일까지 보고서 쓰기');
    expect(screen.queryByTestId('send-button')).toBeNull();
    expect(screen.queryByTestId('attach-button')).toBeNull();
    await fireEvent.changeText(input, '목요일까지 보고서 쓰기');
    await fireEvent.press(screen.getByTestId('message-edit-save'));
    await waitFor(() => expect(screen.queryByTestId('edit-banner')).toBeNull());
    expect(screen.getByTestId('composer-input').props.value).toBe('');
    expect(screen.getByTestId('send-button')).toBeTruthy();

    expect(await screen.findByText('수정됨')).toBeTruthy();
    expect(within(screen.getAllByTestId('bubble-user')[0]!).getByText('목요일까지 보고서 쓰기')).toBeTruthy();
    expect(screen.getAllByTestId('bubble-agent').length).toBe(agentBefore);
  });

  it('cancel leaves the text, and an empty draft disables 저장', async () => {
    await renderScreen(<ChatTab />);
    const bubble = await sendAndOpenMenu('원래 내용');
    await fireEvent(bubble, 'longPress');
    // a half-typed new message must survive the edit
    await fireEvent.changeText(screen.getByTestId('composer-input'), '쓰다 만 말');
    await fireEvent.press(await screen.findByTestId('message-menu-edit'));
    await screen.findByTestId('edit-banner');
    const input = screen.getByTestId('composer-input');
    expect(input.props.value).toBe('원래 내용');
    await fireEvent.changeText(input, '   ');
    expect(screen.getByTestId('message-edit-save').props.accessibilityState?.disabled).toBe(true);
    await fireEvent.changeText(input, '바뀐 내용');
    await fireEvent.press(screen.getByTestId('message-edit-cancel'));
    await waitFor(() => expect(screen.queryByTestId('edit-banner')).toBeNull());
    expect(screen.getByTestId('composer-input').props.value).toBe('쓰다 만 말');
    expect(within(screen.getAllByTestId('bubble-user')[0]!).getByText('원래 내용')).toBeTruthy();
    expect(screen.queryByText('수정됨')).toBeNull();
  });

  it('the chevron shows from the second line, makes the input taller and back, and leaves after a send', async () => {
    await renderScreen(<ChatTab />);
    const input = await screen.findByTestId('composer-input');
    expect(screen.queryByTestId('composer-expand')).toBeNull();
    await fireEvent.changeText(input, '한 줄');
    expect(screen.queryByTestId('composer-expand')).toBeNull();
    await fireEvent.changeText(screen.getByTestId('composer-input'), '첫째 줄\n둘째 줄');
    const toggle = screen.getByTestId('composer-expand');
    expect(toggle.props.accessibilityLabel).toBe('입력창 크게 보기');
    expect(toggle.props.accessibilityState).toEqual({ expanded: false });
    await fireEvent.press(toggle);
    expect(screen.getByTestId('composer-expand').props.accessibilityLabel).toBe('입력창 작게 보기');
    expect(screen.getByTestId('composer-expand').props.accessibilityState).toEqual({ expanded: true });
    await fireEvent.press(screen.getByTestId('send-button'));
    await waitFor(() => expect(screen.queryByTestId('composer-expand')).toBeNull());
  });

  it('the chevron also shows when one long paragraph wraps to a second line', async () => {
    await renderScreen(<ChatTab />);
    const size = (height: number) => ({ nativeEvent: { contentSize: { width: 200, height } } });
    await fireEvent(await screen.findByTestId('composer-input'), 'contentSizeChange', size(38));
    expect(screen.queryByTestId('composer-expand')).toBeNull();
    await fireEvent(screen.getByTestId('composer-input'), 'contentSizeChange', size(60));
    expect(screen.getByTestId('composer-expand')).toBeTruthy();
    await fireEvent(screen.getByTestId('composer-input'), 'contentSizeChange', size(38));
    expect(screen.queryByTestId('composer-expand')).toBeNull();
  });

  it('agent bubbles offer no edit', async () => {
    await renderScreen(<ChatTab />);
    const agent = (await screen.findAllByTestId('bubble-agent'))[0]!;
    expect(agent.props.accessibilityHint).toBeUndefined();
    await fireEvent(agent, 'longPress');
    expect(screen.queryByTestId('message-menu-edit')).toBeNull();
  });

  it('edits a note in 보관소', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    const notes = ports.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    await act(async () => setActiveConversation(notes.id));
    const bubble = await sendAndOpenMenu('우유 사기');
    await fireEvent(bubble, 'longPress');
    await fireEvent.press(await screen.findByTestId('message-menu-edit'));
    await screen.findByTestId('edit-banner');
    // 보관소 has no agent, so the banner says nothing about a reply
    expect(screen.queryByText(/답변은 그대로예요/)).toBeNull();
    await fireEvent.changeText(screen.getByTestId('composer-input'), '우유와 계란 사기');
    await fireEvent.press(screen.getByTestId('message-edit-save'));
    expect(await screen.findByText('수정됨')).toBeTruthy();
    expect(within(screen.getAllByTestId('bubble-user')[0]!).getByText('우유와 계란 사기')).toBeTruthy();
  });
  it('보관소: the menu offers Delete, and confirming removes the note', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    const { ports } = await renderScreen(<ChatTab />);
    const notes = ports.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    await act(async () => setActiveConversation(notes.id));
    const bubble = await sendAndOpenMenu('우유 사기');
    await fireEvent(bubble, 'longPress');
    await fireEvent.press(await screen.findByTestId('message-menu-delete'));
    expect(alert).toHaveBeenCalledTimes(1);
    const [title, , buttons] = alert.mock.calls[0]!;
    expect(title).toBe('메모를 지울까요?');
    // cancelling keeps the note
    expect(buttons!.find((b) => b.style === 'cancel')).toBeTruthy();
    expect(ports.chat.messages(notes.id).getSnapshot().some((m) => m.content === '우유 사기')).toBe(true);
    await act(async () => {
      await buttons!.find((b) => b.style === 'destructive')!.onPress!();
    });
    expect(ports.chat.messages(notes.id).getSnapshot().some((m) => m.content === '우유 사기')).toBe(false);
    await waitFor(() => expect(screen.queryByText('우유 사기')).toBeNull());
    alert.mockRestore();
  });

  it('a normal chat offers no delete for a message', async () => {
    await renderScreen(<ChatTab />);
    const bubble = await sendAndOpenMenu('지우면 안 돼요');
    await fireEvent(bubble, 'longPress');
    await screen.findByTestId('message-menu-edit');
    expect(screen.queryByTestId('message-menu-delete')).toBeNull();
  });

  it('보관소: a file-only note has no bubble, and long press deletes the file', async () => {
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

  it('보관소: hiding a file takes it out of the note and keeps it in 저장소', async () => {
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
