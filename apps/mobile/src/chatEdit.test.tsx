import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';
import ChatTab from '@/app/(tabs)/index';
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
});
