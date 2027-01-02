import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect, useRef, useState } from 'react';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../../app/App';
import { AppProviders } from '../../app/AppProviders';
import { setOnboardingInProgress } from '../../app/onboardingFlag';
import { OPEN_SCREEN_EVENT } from '../../data/live/events';
import { createMockClient } from '../../data/mock/client';
import { i18n } from '../../i18n';
import { createBrowserNative } from '../../native/bridge';
import { AUTOSAVE_MS } from '../notepad/NotePane';

// what is inside the first tab is tested with the board itself
vi.mock('./StorageBoard', () => ({ StorageBoard: () => <p>board</p> }));
vi.mock('@tarry/notepad-editor', async (actual) => ({
  ...(await actual<typeof import('@tarry/notepad-editor')>()),
  // like the real editor, autoFocus is read when it mounts and the focus is taken a timer later
  NotepadEditor: ({ value, onChange, autoFocus }: { value: string; onChange: (v: string) => void; autoFocus?: boolean }) => {
    const box = useRef<HTMLTextAreaElement>(null);
    const [takesFocus] = useState(autoFocus);
    useEffect(() => {
      if (!takesFocus) return;
      const timer = setTimeout(() => box.current?.focus(), 0);
      return () => clearTimeout(timer);
    }, [takesFocus]);
    return <textarea ref={box} aria-label="메모 편집기" value={value} onChange={(e) => onChange(e.target.value)} />;
  },
}));
vi.mock('@tarry/notepad-editor/styles.css', () => ({}));

type Entry = string | { pathname: string; search?: string; hash?: string; state?: unknown };

function open(route: Entry | Entry[], signedIn = true) {
  localStorage.clear();
  setOnboardingInProgress(false);
  const client = createMockClient({ streamDelayMs: 0, signedIn, core: 'online', googleConnected: true });
  const at = { address: '', state: null as unknown, navigate: null as unknown as NavigateFunction };
  function Probe() {
    const location = useLocation();
    at.address = location.pathname + location.search + location.hash;
    at.state = location.state;
    at.navigate = useNavigate();
    return null;
  }
  const user = userEvent.setup();
  render(
    <AppProviders client={client} native={createBrowserNative()}>
      <MemoryRouter initialEntries={Array.isArray(route) ? route : [route]}>
        <App />
        <Probe />
      </MemoryRouter>
    </AppProviders>,
  );
  return { user, client, at };
}

const menu = () => within(screen.getByLabelText('주 메뉴'));
const storageItem = () => menu().getByRole('link', { name: i18n.t('nav.storage') });
const personalTab = () => screen.getByRole('tab', { name: i18n.t('storage.personalFolder') });
const notepadTab = () => screen.getByRole('tab', { name: i18n.t('nav.notepad') });
const notepad = () => screen.findByRole('list', { name: '메모 목록' });
const noNotepad = () => expect(screen.queryByRole('list', { name: '메모 목록' })).toBeNull();

describe('the storage screen tabs', () => {
  it('has no notepad item in the menu', async () => {
    open('/storage');
    await screen.findByText('board');
    expect(menu().queryByRole('link', { name: i18n.t('nav.notepad') })).toBeNull();
    expect(storageItem()).toHaveClass('nav-active');
  });

  it('shows the board on /storage, under one page header', async () => {
    open('/storage');
    expect(await screen.findByText('board')).toBeInTheDocument();
    noNotepad();
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual([i18n.t('nav.storage')]);
  });

  it('is a labelled tab list with its panels', async () => {
    open('/storage');
    const list = await screen.findByRole('tablist', { name: i18n.t('nav.storage') });
    expect(within(list).getAllByRole('tab')).toEqual([personalTab(), notepadTab()]);
    expect(personalTab()).toHaveAttribute('aria-selected', 'true');
    expect(notepadTab()).toHaveAttribute('aria-selected', 'false');
    expect(personalTab()).toHaveAttribute('tabindex', '0');
    expect(notepadTab()).toHaveAttribute('tabindex', '-1');
    const panel = screen.getByRole('tabpanel', { name: i18n.t('storage.personalFolder') });
    expect(personalTab()).toHaveAttribute('aria-controls', panel.id);
    expect(document.getElementById(notepadTab().getAttribute('aria-controls')!)).not.toBeNull();
  });

  it('shows the notepad, and not the board, on /storage?tab=notepad with the menu item still active', async () => {
    open('/storage?tab=notepad');
    expect(await notepad()).toBeInTheDocument();
    expect(screen.queryByText('board')).toBeNull();
    expect(screen.getByRole('tabpanel', { name: i18n.t('nav.notepad') })).toContainElement(await notepad());
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).not.toContain(i18n.t('nav.notepad'));
    expect(storageItem()).toHaveClass('nav-active');
  });

  it('shows the board for an unknown tab value', async () => {
    open('/storage?tab=nope');
    expect(await screen.findByText('board')).toBeInTheDocument();
    expect(personalTab()).toHaveAttribute('aria-selected', 'true');
    noNotepad();
  });

  it('changes the address and the panel on click, and goes back', async () => {
    const { user, at } = open('/storage');
    await screen.findByText('board');
    await user.click(notepadTab());
    expect(at.address).toBe('/storage?tab=notepad');
    expect(await notepad()).toBeInTheDocument();
    expect(screen.queryByText('board')).toBeNull();
    await user.click(personalTab());
    expect(at.address).toBe('/storage');
    expect(screen.getByText('board')).toBeInTheDocument();
    await act(async () => void at.navigate(-1));
    expect(at.address).toBe('/storage?tab=notepad');
    expect(await notepad()).toBeInTheDocument();
  });

  it('opens on the first tab from the menu', async () => {
    const { user, at } = open('/storage?tab=notepad');
    await notepad();
    await user.click(storageItem());
    expect(at.address).toBe('/storage');
    expect(screen.getByText('board')).toBeInTheDocument();
  });

  it('moves between tabs with the arrow, Home and End keys', async () => {
    const { user, at } = open('/storage');
    await screen.findByText('board');
    act(() => personalTab().focus());
    const press = async (key: string, tab: () => HTMLElement, address: string) => {
      await user.keyboard(`{${key}}`);
      expect(at.address).toBe(address);
      expect(tab()).toHaveAttribute('aria-selected', 'true');
      expect(tab()).toHaveFocus();
    };
    await press('ArrowRight', notepadTab, '/storage?tab=notepad');
    await press('ArrowRight', personalTab, '/storage');
    await press('ArrowLeft', notepadTab, '/storage?tab=notepad');
    await press('Home', personalTab, '/storage');
    await press('End', notepadTab, '/storage?tab=notepad');
  });

  const editor = () => screen.findByRole('textbox', { name: '메모 편집기' });
  /** Lets the editor's deferred focus happen. */
  const timers = () => act(() => new Promise<void>((done) => setTimeout(done, 10)));

  it.each(['ArrowRight', 'ArrowLeft', 'End'])('keeps the focus on the tab when %s opens the notepad', async (key) => {
    const { user, at } = open('/storage');
    await screen.findByText('board');
    act(() => personalTab().focus());
    await user.keyboard(`{${key}}`);
    await editor();
    await timers();
    expect(notepadTab()).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(at.address).toBe('/storage');
    expect(personalTab()).toHaveFocus();
  });

  it('gives the editor the focus when the notepad tab is clicked', async () => {
    const { user } = open('/storage');
    await screen.findByText('board');
    await user.click(notepadTab());
    const box = await editor();
    await timers();
    expect(box).toHaveFocus();
  });

  it('gives the editor the focus when a note is chosen in the list, also after arriving by keyboard', async () => {
    const { user } = open('/storage');
    await screen.findByText('board');
    act(() => personalTab().focus());
    await user.keyboard('{ArrowRight}');
    await editor();
    await user.click(screen.getByRole('button', { name: '장 볼 것' }));
    await waitFor(async () => expect(await editor()).toHaveFocus());
  });

  it('saves what was typed when the notepad tab is left', async () => {
    const { user, client } = open('/storage?tab=notepad');
    const editor = await screen.findByRole('textbox', { name: '메모 편집기' });
    const id = client.notepad.getSnapshot().notes[0]!.id;
    fireEvent.change(editor, { target: { value: '탭을 옮기기 전에 쓴 글' } });
    await user.click(personalTab());
    await waitFor(() => expect(client.notepad.note(id).getSnapshot().note?.content).toBe('탭을 옮기기 전에 쓴 글'), { timeout: AUTOSAVE_MS / 2 }); // before the autosave timer
  });

  it('replaces /notepad with the notepad tab, keeping the query, hash and router state', async () => {
    const { at } = open(['/todo', { pathname: '/notepad', search: '?x=1', hash: '#h', state: { from: 'hit' } }]);
    expect(await notepad()).toBeInTheDocument();
    expect(at.address).toBe('/storage?tab=notepad&x=1#h');
    expect(at.state).toEqual({ from: 'hit' });
    await act(async () => void at.navigate(-1));
    expect(at.address).toBe('/todo');
  });

  it('opens the notepad tab when a screen asks for notepad, and the first tab for storage', async () => {
    const { at } = open('/todo');
    await screen.findByRole('heading', { name: 'Todo' });
    const ask = (name: string) => act(() => void window.dispatchEvent(new CustomEvent(OPEN_SCREEN_EVENT, { detail: { screen: name } })));
    ask('notepad');
    expect(await notepad()).toBeInTheDocument();
    expect(at.address).toBe('/storage?tab=notepad');
    ask('storage');
    expect(await screen.findByText('board')).toBeInTheDocument();
    expect(at.address).toBe('/storage');
  });

  it('returns to the notepad tab after signing in', async () => {
    const { client, at } = open('/storage?tab=notepad', false);
    await waitFor(() => expect(at.address).toBe('/auth'));
    await act(() => client.auth.signInWithPassword('a@b.co', 'password1'));
    await waitFor(() => expect(at.address).toBe('/storage?tab=notepad'));
  });
});
