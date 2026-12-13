import { useEffect, useMemo, useRef, useState, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/Icon';
import { IconButton } from '../../components/ui';
import { useConversations, useProfile } from '../../data/hooks';
import type { SearchHit } from '../../data/ports';
import { useTarryClient } from '../../data/provider';
import { defaultAgentName } from '../../i18n';
import { formatWhen } from '../../lib/format';
import { snippetParts } from './searchText';

const DEBOUNCE_MS = 250;

type SearchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'done'; hits: SearchHit[] };

/** Searches `query` (trimmed) after a short pause; an answer to an older keyword is dropped. */
export function useMessageSearch(query: string): SearchState {
  const client = useTarryClient();
  const [state, setState] = useState<SearchState>({ status: 'idle' });
  const word = query.trim();
  useEffect(() => {
    if (!word) {
      setState({ status: 'idle' });
      return;
    }
    setState({ status: 'loading' });
    let current = true;
    const timer = setTimeout(() => {
      client.chat.search(word).then(
        (hits) => current && setState({ status: 'done', hits }),
        () => current && setState({ status: 'failed' }),
      );
    }, DEBOUNCE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [word, client]);
  return state;
}

/** The field at the top of the conversation list. Escape clears it. */
export function SearchField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="conv-search">
      <Icon name="search" size={15} className="conv-search-icon" />
      <input
        ref={ref}
        type="text"
        role="searchbox"
        className="conv-search-input"
        aria-label={t('chat.searchPlaceholder')}
        placeholder={t('chat.searchPlaceholder')}
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.preventDefault();
            onChange('');
          }
        }}
      />
      {value && (
        <IconButton
          icon="x"
          size={13}
          className="conv-search-clear"
          label={t('chat.searchClear')}
          onClick={() => {
            onChange('');
            ref.current?.focus();
          }}
        />
      )}
    </div>
  );
}

/** Replaces the conversation list while the field has text. */
export function SearchResults({ query, onPick, listRef }: { query: string; onPick: (hit: SearchHit) => void; listRef?: Ref<HTMLUListElement> }) {
  const { t } = useTranslation();
  const { conversations } = useConversations();
  const { profile } = useProfile();
  const state = useMessageSearch(query);
  const word = query.trim();
  const agentName = profile?.agent.name ?? defaultAgentName();
  const titles = useMemo(
    () => new Map(conversations.map((c) => [c.id, c.kind === 'notes' ? t('chat.notes') : c.title || t('chat.newConversation')])),
    [conversations, t],
  );
  // 보관소 has no message view any more, so a hit inside it would lead nowhere
  const notesIds = useMemo(() => new Set(conversations.filter((c) => c.kind === 'notes').map((c) => c.id)), [conversations]);
  const hits = state.status === 'done' ? state.hits.filter((h) => !notesIds.has(h.conversationId)) : [];
  return (
    <div className="conv-results">
      <p className="sr-only" role="status" aria-live="polite">
        {state.status === 'done' ? (hits.length > 0 ? t('chat.searchCount', { count: hits.length }) : t('chat.searchEmpty')) : state.status === 'failed' ? t('chat.searchFailed') : ''}
      </p>
      {state.status === 'loading' && <p className="muted small conv-empty">{t('chat.searching')}</p>}
      {state.status === 'failed' && <p className="field-error conv-empty">{t('chat.searchFailed')}</p>}
      {state.status === 'done' && hits.length === 0 && <p className="muted small conv-empty">{t('chat.searchEmpty')}</p>}
      {hits.length > 0 && (
        <ul ref={listRef} className="conv-list conv-hits" aria-label={t('chat.searchResults')}>
          {hits.map((h) => (
            <li key={h.messageId}>
              <div className="conv">
                <button type="button" className="conv-main conv-hit" onClick={() => onPick(h)}>
                  <span className="conv-title truncate">{titles.get(h.conversationId) ?? t('chat.newConversation')}</span>
                  <span className="muted small truncate conv-hit-meta">
                    {h.role === 'user' ? t('chat.searchMe') : agentName} · {formatWhen(h.createdAt) ?? ''}
                  </span>
                  <span className="conv-snippet">
                    {snippetParts(h.text, word).map((p, i) => (p.match ? <mark key={i}>{p.text}</mark> : p.text))}
                  </span>
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
