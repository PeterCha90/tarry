import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AgentCatalog } from '@tarry/shared';
import { renderWithProviders } from '../../test/render';
import { Composer } from './Composer';

const catalog: AgentCatalog = {
  v: 1,
  commands: [{ name: 'mcp', description: 'List MCP servers' }],
  skills: [
    { name: 'pdf', description: 'Read PDFs', enabled: true },
    { name: 'docx', description: 'Write Word files', enabled: true },
    { name: 'old', description: 'Disabled one', enabled: false },
  ],
  mcp: [],
};

function setup(slashCatalog?: AgentCatalog | null) {
  const onSend = vi.fn();
  const utils = renderWithProviders(<Composer onSend={onSend} {...(slashCatalog !== undefined ? { slashCatalog } : {})} />);
  const input = screen.getByRole('textbox') as HTMLTextAreaElement;
  return { ...utils, onSend, input };
}

describe('slash menu', () => {
  it('opens on / and filters', async () => {
    const { user, input } = setup(catalog);
    await user.type(input, '/');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      expect.stringContaining('/mcp'),
      expect.stringContaining('/docx'),
      expect.stringContaining('/pdf'),
    ]);
    expect(input).toHaveAttribute('aria-controls', screen.getByRole('listbox').id);
    await user.type(input, 'pd');
    const opts = screen.getAllByRole('option');
    expect(opts[0]).toHaveTextContent('/pdf');
    expect(opts[0]).toHaveAttribute('aria-selected', 'true');
    expect(input).toHaveAttribute('aria-activedescendant', opts[0]!.id);
  });

  it('picks with the keyboard', async () => {
    const { user, input, onSend } = setup(catalog);
    await user.type(input, '/');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(input.value).toBe('/docx ');
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.queryByRole('listbox')).toBeNull();

    await user.clear(input);
    await user.type(input, '/');
    await user.keyboard('{ArrowDown}{Tab}');
    expect(input.value).toBe('/docx ');
  });

  it('wraps around with the arrow keys', async () => {
    const { user, input } = setup(catalog);
    await user.type(input, '/');
    await user.keyboard('{ArrowUp}{Enter}');
    expect(input.value).toBe('/pdf ');
  });

  it('closes on Esc and then Enter sends', async () => {
    const { user, input, onSend } = setup(catalog);
    await user.type(input, '/');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.keyboard('{Enter}');
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onSend.mock.calls[0]![0]).toBe('/');
  });

  it('reopens after Esc when the text changes', async () => {
    const { user, input } = setup(catalog);
    await user.type(input, '/');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    await user.type(input, 'p');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('reopens on a fresh / after Esc and send', async () => {
    const { user, input, onSend } = setup(catalog);
    await user.type(input, '/');
    await user.keyboard('{Escape}{Enter}');
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(input.value).toBe('');
    await user.type(input, '/');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
  });

  it('a composing Enter does not send on the plain path', async () => {
    const { user, input, onSend } = setup(catalog);
    await user.type(input, 'hello');
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    expect(onSend).not.toHaveBeenCalled();
  });

  it('picks with the mouse without leaving the textarea', async () => {
    const { user, input } = setup(catalog);
    await user.type(input, '/');
    await user.click(screen.getByRole('option', { name: /\/pdf/ }));
    expect(input.value).toBe('/pdf ');
    expect(input).toHaveFocus();
  });

  it('Enter while composing does not pick', async () => {
    const { user, input, onSend } = setup(catalog);
    await user.type(input, '/');
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(input, { key: 'Enter', keyCode: 229 });
    fireEvent.keyDown(input, { key: 'ArrowDown', isComposing: true });
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(screen.getAllByRole('option')[0]).toHaveAttribute('aria-selected', 'true');
    expect(input.value).toBe('/');
    expect(onSend).not.toHaveBeenCalled();
  });

  it.each([undefined, null])('stays closed without a catalog (%s)', async (c) => {
    const { user, input } = setup(c);
    await user.type(input, '/');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(input).not.toHaveAttribute('aria-controls');
  });

  it('closes after a space', async () => {
    const { user, input } = setup(catalog);
    await user.type(input, '/pdf ');
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
