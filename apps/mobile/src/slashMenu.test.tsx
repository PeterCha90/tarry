import { act, fireEvent, screen } from '@testing-library/react-native';
import ChatTab from '@/app/(tabs)/index';
import SettingsTab from '@/app/(tabs)/settings';
import { setActiveConversation } from '@/state/app';
import { renderScreen } from '@/test/utils';

describe('slash menu', () => {
  it('opens on / and picks with a tap', async () => {
    await renderScreen(<ChatTab />);
    const input = screen.getByTestId('composer-input');
    await fireEvent.changeText(input, '/');
    expect(await screen.findByTestId('slash-menu')).toBeTruthy();
    expect(screen.getByLabelText(/^\/mcp/)).toBeTruthy();
    expect(screen.getByLabelText(/^\/docx/)).toBeTruthy();
    const pdf = screen.getByLabelText(/^\/pdf/);
    expect(pdf.props.accessibilityRole).toBe('button');
    await fireEvent.press(pdf);
    expect(screen.getByTestId('composer-input').props.value).toBe('/pdf ');
    expect(screen.queryByTestId('slash-menu')).toBeNull();
  });

  it('narrows while typing and closes after a space', async () => {
    await renderScreen(<ChatTab />);
    await fireEvent.changeText(screen.getByTestId('composer-input'), '/pd');
    expect(screen.queryByLabelText(/^\/docx/)).toBeNull();
    expect(screen.getByLabelText(/^\/pdf/)).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('composer-input'), '/pdf summarize');
    expect(screen.queryByTestId('slash-menu')).toBeNull();
  });

  it('stays closed in notes', async () => {
    const { ports } = await renderScreen(<ChatTab />);
    const notes = ports.chat.conversations.getSnapshot().find((c) => c.kind === 'notes')!;
    await act(async () => setActiveConversation(notes.id));
    await fireEvent.changeText(await screen.findByTestId('composer-input'), '/');
    expect(screen.queryByTestId('slash-menu')).toBeNull();
  });

  it('puts the cursor after the inserted command', async () => {
    await renderScreen(<ChatTab />);
    await fireEvent.changeText(screen.getByTestId('composer-input'), '/');
    await fireEvent.press(await screen.findByLabelText(/^\/pdf/));
    expect(screen.getByTestId('composer-input').props.selection).toEqual({ start: 5, end: 5 });
  });

  it('stays closed without a catalog', async () => {
    await renderScreen(<ChatTab />, { agentCatalog: null });
    await fireEvent.changeText(screen.getByTestId('composer-input'), '/');
    expect(screen.queryByTestId('slash-menu')).toBeNull();
  });
});

describe('Settings skills list', () => {
  it('lists skills and MCP servers read-only', async () => {
    await renderScreen(<SettingsTab />);
    expect(await screen.findByText('스킬 & MCP')).toBeTruthy();
    expect(screen.getByText('설치와 켜고 끄기는 PC에서 하거나 태리에게 말해서 할 수 있어요.')).toBeTruthy();
    expect(screen.getByTestId('skill-row-pdf')).toBeTruthy();
    expect(screen.getByTestId('skill-row-mcp-home-assistant')).toBeTruthy();
    expect(screen.getAllByText('켜짐').length).toBeGreaterThan(0);
    expect(screen.getAllByText('꺼짐').length).toBeGreaterThan(0);
    expect(screen.queryAllByRole('switch')).toHaveLength(0);
  });

  it('shows the empty text without a catalog', async () => {
    await renderScreen(<SettingsTab />, { agentCatalog: null });
    expect(await screen.findByText('아직 등록된 스킬이나 MCP 서버가 없어요.')).toBeTruthy();
  });
});
