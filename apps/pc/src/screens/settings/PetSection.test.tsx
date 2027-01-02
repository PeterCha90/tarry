/** The puppy's card in Settings. */
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { petVaultKey } from '@tarry/client';
import { MOCK_USER_ID } from '../../data/mock/seed';
import { PET_SWITCH_KEY } from '../../pet/petSwitch';
import { renderApp } from '../../test/render';

const SHOW = '바탕화면에 강아지 보이기';

describe('Settings, puppy', () => {
  it('has the switch, what it keeps to, and the way to the puppy’s home', async () => {
    const { user } = renderApp({ route: '/settings' });
    expect(screen.getByRole('heading', { name: '강아지' })).toBeInTheDocument();
    expect(screen.getByText('태리를 다시 켜도 그대로예요')).toBeInTheDocument();
    await user.click(screen.getByRole('switch', { name: SHOW }));
    expect(screen.getByRole('switch', { name: SHOW })).toBeChecked();
    expect(localStorage.getItem(PET_SWITCH_KEY)).toBe('1');
    await user.click(screen.getByRole('button', { name: '강아지 집 열기' }));
    // the home has loaded, and shows the same switch
    expect(await screen.findByRole('heading', { name: '내 강아지' }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: '강아지' })).not.toBeInTheDocument();
    expect(screen.getByRole('switch', { name: SHOW })).toBeChecked();
  });

  it('deleting the account removes the record of this PC', async () => {
    const { user } = renderApp({ route: '/settings' });
    await user.click(screen.getByRole('switch', { name: SHOW }));
    await waitFor(() => expect(localStorage.getItem(petVaultKey(MOCK_USER_ID))).not.toBeNull());
    await user.click(screen.getByRole('button', { name: '계정 삭제' }));
    await user.type(screen.getByRole('textbox', { name: '삭제 확인' }), '삭제');
    await user.click(screen.getByRole('button', { name: '영구 삭제' }));
    await waitFor(() => expect(localStorage.getItem(petVaultKey(MOCK_USER_ID))).toBeNull());
    expect(localStorage.getItem(PET_SWITCH_KEY)).toBe('1');
  });
});
