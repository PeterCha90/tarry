import { useState } from 'react';
import { Icon } from '../../components/Icon';
import { Badge, Banner, Button, ConfirmDialog, EmptyState, IconButton, PageHeader, SearchInput, Spinner, useToast } from '../../components/ui';
import { useCoreStatus, useMemory } from '../../data/hooks';
import type { MemoryItem } from '../../data/ports';
import { relativeDay } from '../../lib/format';

const TRUST: Record<MemoryItem['trust'], { label: string; tone: 'success' | 'info' | 'warning' }> = {
  operator_authored: { label: '내가 알려준 것', tone: 'success' },
  tool_result: { label: '도구 결과', tone: 'info' },
  model_generated: { label: 'AI가 정리', tone: 'warning' },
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
      <PageHeader title="기억" subtitle="태리가 기억하는 취향과 작업 맥락이에요. 내 PC에만 저장돼요" />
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
              {mem.items.map((m) => (
                <li key={m.id} className="mem card">
                  <div className="mem-main">
                    <div className="row">
                      <Icon name="memory" size={16} />
                      <h3>{m.title}</h3>
                    </div>
                    <p className="mem-content">{m.content}</p>
                    <div className="row small">
                      <Badge>{m.project}</Badge>
                      <Badge tone={TRUST[m.trust].tone}>{TRUST[m.trust].label}</Badge>
                      <span className="muted">{relativeDay(new Date(m.updatedAt))}</span>
                    </div>
                  </div>
                  <IconButton icon="trash" label={`${m.title} 삭제`} onClick={() => setToDelete(m)} />
                </li>
              ))}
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
