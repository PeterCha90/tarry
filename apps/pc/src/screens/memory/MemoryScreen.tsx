import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../components/Icon';
import { Badge, Banner, Button, ConfirmDialog, EmptyState, IconButton, PageHeader, SearchInput, Spinner, useToast } from '../../components/ui';
import { useCoreStatus, useMemory } from '../../data/hooks';
import type { IconName } from '../../components/Icon';
import type { MemoryItem } from '../../data/ports';
import { formatWhen } from '../../lib/format';

const TRUST = {
  operator_authored: { label: 'memory.trustOperator', tone: 'success' },
  tool_result: { label: 'memory.trustTool', tone: 'info' },
  model_generated: { label: 'memory.trustModel', tone: 'warning' },
} as const satisfies Record<NonNullable<MemoryItem['trust']>, { label: string; tone: 'success' | 'info' | 'warning' }>;

const KIND = {
  conversation: { label: 'memory.kindConversation', icon: 'chat' },
  handoff: { label: 'memory.kindHandoff', icon: 'refresh' },
  note: { label: 'memory.kindNote', icon: 'memory' },
} as const satisfies Record<MemoryItem['kind'], { label: string; icon: IconName }>;

/** `assistant` is the chat itself; other projects are workspace folders worth naming. */
const projectLabel = (p: string) => {
  const name = p.split('/').pop() ?? '';
  return name && name !== 'assistant' ? name : null;
};

/** MEM-6: list / search / delete. Memory lives only on the Core PC, so offline = read disabled. */
export function MemoryScreen() {
  const { t } = useTranslation();
  const core = useCoreStatus();
  const mem = useMemory();
  const toast = useToast();
  const [toDelete, setToDelete] = useState<MemoryItem | null>(null);
  const { view } = mem;

  return (
    <div className="page memory-page">
      <PageHeader title={t('nav.memory')} />
      <div className="toolbar">
        <div className="grow"><SearchInput value={mem.query} onChange={mem.setQuery} placeholder={t('memory.search')} label={t('memory.search')} disabled={!mem.readable} /></div>
      </div>

      <div className="page-scroll">
        {view.kind === 'offline' && (
          <div className="locked" data-testid="memory-offline">
            <EmptyState
              icon="wifi-off"
              title={t('memory.offlineTitle')}
              hint={t('memory.offlineHint', { device: core.coreDeviceName ?? 'Core PC' })}
            />
          </div>
        )}
        {view.kind === 'disabled' && (
          <EmptyState
            icon="memory"
            title={t('memory.disabledTitle')}
            hint={t('memory.disabledHint')}
            action={<Button variant="primary" onClick={() => void core.setMemoryEnabled(true)}>{t('memory.enable')}</Button>}
          />
        )}
        {view.kind === 'loading' && <div className="center-pad"><Spinner size={24} /></div>}
        {view.kind === 'error' && <Banner tone="danger" icon="alert" title={t('memory.loadFailed')} action={<Button size="sm" onClick={() => void mem.reload()}>{t('common.retry')}</Button>}>{view.message}</Banner>}

        {view.kind === 'ready' && (
          mem.items.length === 0 ? (
            <EmptyState icon="memory" title={mem.query ? t('memory.noResults') : t('memory.emptyTitle')} hint={mem.query ? t('memory.tryOther') : t('memory.emptyHint')} />
          ) : (
            <ul className="mem-list">
              {mem.items.map((m) => {
                const kind = KIND[m.kind];
                const project = projectLabel(m.project);
                const when = m.updatedAt ? formatWhen(m.updatedAt) : null;
                // Tarry writes conversation records itself, so their trust class says nothing to the reader
                const trust = m.trust && m.kind !== 'conversation' ? TRUST[m.trust] : null;
                return (
                  <li key={m.id} className="mem card">
                    <span className="mem-icon" aria-hidden><Icon name={kind.icon} size={16} /></span>
                    <div className="mem-main">
                      <h3 className="mem-title">{m.title}</h3>
                      {m.content && <p className="mem-content">{m.content}</p>}
                      <div className="mem-meta small">
                        <Badge>{t(kind.label)}</Badge>
                        {project && <Badge tone="info">{project}</Badge>}
                        {trust && <Badge tone={trust.tone}>{t(trust.label)}</Badge>}
                        {when && <time className="muted" dateTime={m.updatedAt ?? undefined}>{when}</time>}
                      </div>
                    </div>
                    <IconButton icon="trash" label={t('memory.deleteNamed', { title: m.title })} onClick={() => setToDelete(m)} />
                  </li>
                );
              })}
            </ul>
          )
        )}
      </div>

      <ConfirmDialog
        open={!!toDelete}
        title={t('memory.deleteTitle')}
        message={toDelete ? t('memory.deleteBody', { title: toDelete.title }) : ''}
        confirmLabel={t('memory.deleteConfirm')}
        onClose={() => setToDelete(null)}
        onConfirm={async () => {
          if (!toDelete) return;
          await mem.remove(toDelete.id);
          toast.show(t('memory.deleted'));
        }}
      />
    </div>
  );
}
