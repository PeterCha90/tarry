import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LANG_CACHE_KEY, applyLanguage } from '../i18n';
import { renderApp } from '../test/render';

describe('language', () => {
  it('switches the whole app instantly from Settings, caches it and syncs to the account', async () => {
    const { user, client } = renderApp({ route: '/settings' });
    const section = (await screen.findByRole('heading', { name: '언어 / Language' })).closest('section, div.card, .section') as HTMLElement;
    expect(await client.language.get()).toBeNull();
    await user.click(within(section).getByRole('radio', { name: 'English' }));

    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Chat' })).toBeInTheDocument();
    expect(screen.queryByText('내 비서')).not.toBeInTheDocument();
    expect(screen.getByText('My assistant')).toBeInTheDocument();
    expect(localStorage.getItem(LANG_CACHE_KEY)).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    await waitFor(async () => expect(await client.language.get()).toBe('en'));

    // and back
    await user.click(screen.getByRole('radio', { name: '한국어' }));
    expect(await screen.findByRole('heading', { name: '설정' })).toBeInTheDocument();
    await waitFor(async () => expect(await client.language.get()).toBe('ko'));
  });

  it('shows the sign-in screen in the cached language before login', async () => {
    localStorage.setItem(LANG_CACHE_KEY, 'en');
    await applyLanguage('en', false);
    renderApp({ route: '/auth', mock: { signedIn: false }, keepStorage: true });
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });

  it("applies the account's language after sign-in when it differs from the cache", async () => {
    localStorage.setItem(LANG_CACHE_KEY, 'ko');
    renderApp({ route: '/settings', mock: { language: 'en' }, keepStorage: true });
    expect(await screen.findByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(localStorage.getItem(LANG_CACHE_KEY)).toBe('en');
  });

  it('English mock content: chat empty state, composer and todo screen', async () => {
    await applyLanguage('en', false);
    const { user } = renderApp({ route: '/chat', mock: { language: 'en', demo: false, core: 'online' }, keepStorage: true });
    expect(await screen.findByText('How can I help?')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Ask Tarry to do anything')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: 'Todo' }));
    expect(await screen.findByText('No to-dos yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New to-do' })).toBeInTheDocument();
  });
});
