import { useState } from 'react';
import { Icon } from '../../components/Icon';
import { Badge, Banner, Button, ConfirmDialog, EmptyState, IconButton, PageHeader, SearchInput, Spinner, useToast } from '../../components/ui';
import { useCoreStatus, useMemory } from '../../data/hooks';
import type { IconName } from '../../components/Icon';
import type { MemoryItem } from '../../data/ports';
import { formatWhenKo } from '../../lib/format';

const TRUST: Record<NonNullable<MemoryItem['trust']>, { label: string; tone: 'success' | 'info' | 'warning' }> = {
  operator_authored: { label: '내가 알려준 것', tone: 'success' },
  tool_result: { label: '도구 결과', tone: 'info' },
  model_generated: { label: 'AI가 정리', tone: 'warning' },
};

const KIND: Record<MemoryItem['kind'], { label: string; icon: IconName }> = {
  conversation: { label: '대화', icon: 'chat' },
  handoff: { label: '엔진 인수인계', icon: 'refresh' },
  note: { label: '메모', icon: 'memory' },
};

/** `assistant` is the chat itself; other projects are workspace folders worth naming. */
const projectLabel = (p: string) => {
  const name = p.split('/').pop() ?? '';
  return name && name !== 'assistant' ? name : null;
};

/** MEM-6: list / search / delete. Memory lives only on the Core PC, so offline = read disabled. */
export function MemoryScreen() {
  const core = useCoreStatus();
  const mem = useMemory();
  const toast = useToast();
  const [toDelete, setToDelete] = useState<MemoryItem | null>(null);
  const { view } = mem;

  return (
    <div className="page">
      <PageHeader title="기억" />
      <div className="toolbar">
        <div className="grow"><SearchInput value={mem.query} onChange={mem.setQuery} placeholder="기억 검색" label="기억 검색" disabled={!mem.readable} /></div>
      </div>

      <div className="page-scroll">
        {view.kind === 'offline' && (
          <div className="locked" data-testid="memory-offline">
            <EmptyState
              icon="wifi-off"
              title="PC가 오프라인이라 기억을 볼 수 없어요"
              hint={`기억은 ${core.coreDeviceName ?? 'Core PC'}에만 저장돼 있어요. PC가 다시 켜지면 바로 볼 수 있어요.`}
            />
          </div>
        )}
        {view.kind === 'disabled' && (
          <EmptyState
            icon="memory"
            title="기억 기능이 꺼져 있어요"
            hint="설정에서 기억(ai-memory)을 켜면 태리가 대화에서 알게 된 내용을 기억해요."
            action={<Button variant="primary" onClick={() => void core.setMemoryEnabled(true)}>기억 켜기</Button>}
          />
        )}
        {view.kind === 'loading' && <div className="center-pad"><Spinner size={24} /></div>}
        {view.kind === 'error' && <Banner tone="danger" icon="alert" title="기억을 불러오지 못했어요" action={<Button size="sm" onClick={() => void mem.reload()}>다시 시도</Button>}>{view.message}</Banner>}

        {view.kind === 'ready' && (
          mem.items.length === 0 ? (
            <EmptyState icon="memory" title={mem.query ? '검색 결과가 없어요' : '아직 기억한 게 없어요'} hint={mem.query ? '다른 단어로 찾아보세요.' : '대화하다가 "이건 기억해 줘"라고 말해 보세요.'} />
          ) : (
            <ul className="mem-list">
              {mem.items.map((m) => {
                const kind = KIND[m.kind];
                const project = projectLabel(m.project);
                const when = m.updatedAt ? formatWhenKo(m.updatedAt) : null;
                // Tarry writes conversation records itself, so their trust class says nothing to the reader
                const trust = m.trust && m.kind !== 'conversation' ? TRUST[m.trust] : null;
                return (
                  <li key={m.id} className="mem card">
                    <span className="mem-icon" aria-hidden><Icon name={kind.icon} size={16} /></span>
                    <div className="mem-main">
                      <h3 className="mem-title">{m.title}</h3>
                      {m.content && <p className="mem-content">{m.content}</p>}
                      <div className="mem-meta small">
                        <Badge>{kind.label}</Badge>
                        {project && <Badge tone="info">{project}</Badge>}
                        {trust && <Badge tone={trust.tone}>{trust.label}</Badge>}
                        {when && <time className="muted" dateTime={m.updatedAt ?? undefined}>{when}</time>}
                      </div>
                    </div>
                    <IconButton icon="trash" label={`${m.title} 삭제`} onClick={() => setToDelete(m)} />
                  </li>
                );
              })}
            </ul>
          )
        )}
      </div>

      <ConfirmDialog
        open={!!toDelete}
        title="이 기억을 지울까요?"
        message={toDelete ? `'${toDelete.title}'을(를) 잊어요. 되돌릴 수 없어요.` : ''}
        confirmLabel="지우기"
        onClose={() => setToDelete(null)}
        onConfirm={async () => {
          if (!toDelete) return;
          await mem.remove(toDelete.id);
          toast.show('기억을 지웠어요');
        }}
      />
    </div>
  );
}
