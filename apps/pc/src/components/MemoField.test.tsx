import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { MemoField } from './MemoField';

function Host({ initial, disabled }: { initial: string; disabled?: boolean }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <MemoField id="memo" label="메모" value={value} onChange={setValue} disabled={disabled} />
      <button type="button">other</button>
    </>
  );
}

describe('MemoField', () => {
  it('draws a saved memo as Markdown, and a click turns it into the text box', async () => {
    const user = userEvent.setup();
    render(<Host initial={'- first\n- **bold** item'} />);
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('bold').tagName).toBe('STRONG');

    await user.click(screen.getByRole('button', { name: '메모' }));
    const box = screen.getByRole('textbox');
    expect(box).toHaveFocus();
    expect(box).toHaveValue('- first\n- **bold** item');
  });

  it('goes back to the drawn memo with the new text once the box loses focus', async () => {
    const user = userEvent.setup();
    render(<Host initial="one" />);
    await user.click(screen.getByRole('button', { name: '메모' }));
    await user.clear(screen.getByRole('textbox'));
    await user.type(screen.getByRole('textbox'), '# Title');
    await user.click(screen.getByRole('button', { name: 'other' }));
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Title' })).toBeInTheDocument();
  });

  it('starts as a text box when there is no memo yet, and stays one while empty', async () => {
    const user = userEvent.setup();
    render(<Host initial="" />);
    expect(screen.getByRole('textbox')).toBeInTheDocument();
    await user.click(screen.getByRole('textbox'));
    await user.click(screen.getByRole('button', { name: 'other' }));
    expect(screen.getByRole('textbox')).toBeInTheDocument();
  });

  it('does not open for editing when disabled', async () => {
    const user = userEvent.setup();
    render(<Host initial="**read only**" disabled />);
    await user.click(screen.getByText('read only'));
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});
