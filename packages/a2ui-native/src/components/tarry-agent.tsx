import { memo, useState, type ReactNode } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { radius, spacing } from '@tarry/shared/tokens';
import { makeAction, useAction, useProviderRead, useUiState } from '../context.js';
import { engineName } from '../logic.js';
import { textStyle, themedStyles, toneColors, monoFont } from '../theme.js';
import type { NodeProps } from '../types.js';
import { IconGlyph, Touch } from '../ui.js';

const useStyles = themedStyles((t) => ({
  card: {
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: t.colors.border,
    backgroundColor: t.colors.surface,
  },
  title: textStyle(t, 'body', { fontWeight: '600' }),
  body: textStyle(t, 'body'),
  muted: textStyle(t, 'label', { color: t.colors.textMuted }),
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  btnRow: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  btn: { minHeight: 44, paddingHorizontal: spacing.lg, borderRadius: radius.md, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  btnText: textStyle(t, 'body', { fontWeight: '600' }),
  diffLine: { fontFamily: monoFont, fontSize: 12, lineHeight: 18, paddingHorizontal: spacing.sm },
}));

function Card({ children, label }: { children: ReactNode; label?: string }) {
  const { s } = useStyles();
  return (
    <View style={s.card} accessible={label ? true : false} accessibilityLabel={label}>
      {children}
    </View>
  );
}

// ---- MemoryCard -------------------------------------------------------------

export const MemoryCard = memo(function MemoryCard({ c }: NodeProps<'MemoryCard'>) {
  const { t, s } = useStyles();
  const run = useAction(c.id);
  const [armed, setArmed] = useUiState(c.id, 'forget', 'idle' as 'idle' | 'armed' | 'sent' | 'error');
  const edit = () => void run(makeAction('agent.send', { request: 'memory.edit', pagePath: c.pagePath, excerpt: c.excerpt }));
  const forget = async () => {
    if (armed !== 'armed') return setArmed('armed');
    try {
      await run(makeAction('memory.forget', { pagePath: c.pagePath }));
      setArmed('sent');
    } catch {
      setArmed('error');
    }
  };
  return (
    <Card>
      <View style={s.row}>
        <IconGlyph name="sparkles" size={16} color={t.colors.primary} />
        <Text style={s.title}>이걸 기억했어요</Text>
      </View>
      <Text style={s.body}>{c.excerpt}</Text>
      <Text style={s.muted} numberOfLines={1}>
        {c.pagePath}
      </Text>
      {armed === 'sent' ? (
        <Text style={[s.muted, { color: t.tones.success.fg }]}>잊도록 요청했어요</Text>
      ) : (
        <View style={s.btnRow}>
          <Touch onPress={edit} label="기억 수정" style={[s.btn, { borderColor: t.colors.borderStrong, backgroundColor: t.colors.surface }]}>
            <Text style={s.btnText}>수정</Text>
          </Touch>
          <Touch
            onPress={() => void forget()}
            label={armed === 'armed' ? '정말 잊기, 한 번 더 누르면 삭제돼요' : '이 기억 잊기'}
            style={[s.btn, { borderColor: t.tones.danger.border, backgroundColor: armed === 'armed' ? t.tones.danger.solid : t.tones.danger.bg }]}
          >
            <Text style={[s.btnText, { color: armed === 'armed' ? '#FFFFFF' : t.tones.danger.fg }]}>{armed === 'armed' ? '정말 잊을까요?' : '잊기'}</Text>
          </Touch>
        </View>
      )}
      {armed === 'error' ? <Text style={[s.muted, { color: t.tones.danger.fg }]}>처리하지 못했어요. 다시 시도해 주세요</Text> : null}
    </Card>
  );
});

// ---- HandoffCard --------------------------------------------------------------

export const HandoffCard = memo(function HandoffCard({ c }: NodeProps<'HandoffCard'>) {
  const { t, s } = useStyles();
  return (
    <Card label={`${engineName(c.fromEngine)}에서 ${engineName(c.toEngine)}로 인수인계`}>
      <View style={s.row}>
        <Text style={s.title}>{engineName(c.fromEngine)}</Text>
        <IconGlyph name="arrow-right" size={16} color={t.colors.textMuted} />
        <Text style={s.title}>{engineName(c.toEngine)}</Text>
      </View>
      <Text style={s.body}>{c.summary}</Text>
      {c.nextSteps.length > 0 ? (
        <View style={{ gap: spacing.xs }}>
          <Text style={s.muted}>다음에 할 일</Text>
          {c.nextSteps.map((step, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: spacing.sm }}>
              <Text style={[s.body, { minWidth: 18 }]}>{`${i + 1}.`}</Text>
              <Text style={[s.body, { flex: 1 }]}>{step}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </Card>
  );
});

// ---- EngineStatus ----------------------------------------------------------------

export const EngineStatus = memo(function EngineStatus({ c }: NodeProps<'EngineStatus'>) {
  const { t, s } = useStyles();
  const info = useProviderRead((p) => p.getEngineStatus?.(), [c.id]);
  if (!info) {
    return (
      <Card>
        <Text style={s.muted}>엔진 상태를 확인할 수 없어요</Text>
      </Card>
    );
  }
  return (
    <Card>
      <View style={s.row} accessible accessibilityLabel={`Core PC ${info.coreOnline ? '온라인' : '오프라인'}`}>
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: info.coreOnline ? t.status.online : t.status.offline }} />
        <Text style={s.title}>{info.coreOnline ? 'Core PC 온라인' : 'Core PC 오프라인'}</Text>
      </View>
      {info.engines.map((e) => (
        <View key={e.id} style={s.row} accessible accessibilityLabel={`${engineName(e.id)} ${e.available ? '사용 가능' : '사용 불가'}`}>
          <IconGlyph name={e.available ? 'success' : 'close'} size={14} color={e.available ? t.tones.success.solid : t.colors.textMuted} />
          <Text style={[s.body, !e.available ? { color: t.colors.textMuted } : null]}>{engineName(e.id)}</Text>
        </View>
      ))}
    </Card>
  );
});

// ---- ToolCallSummary --------------------------------------------------------------------

const CALL_STATUS = {
  pending: { icon: 'clock', label: '대기', tone: 'neutral' },
  running: { icon: 'refresh', label: '실행 중', tone: 'info' },
  done: { icon: 'success', label: '완료', tone: 'success' },
  error: { icon: 'error', label: '오류', tone: 'danger' },
} as const;

export const ToolCallSummary = memo(function ToolCallSummary({ c }: NodeProps<'ToolCallSummary'>) {
  const { t, s } = useStyles();
  const [open, setOpen] = useUiState(c.id, 'open', false);
  const done = c.calls.filter((x) => x.status === 'done').length;
  const failed = c.calls.filter((x) => x.status === 'error').length;
  const running = c.calls.filter((x) => x.status === 'running' || x.status === 'pending').length;
  const summary = `도구 ${c.calls.length}개 실행${running ? ` · 진행 중 ${running}` : ''}${failed ? ` · 오류 ${failed}` : ''}${!running && !failed ? ' · 모두 완료' : done && (running || failed) ? ` · 완료 ${done}` : ''}`;
  return (
    <View style={s.card}>
      <Touch onPress={() => setOpen(!open)} label={`${summary}, ${open ? '펼침' : '접힘'}`} style={s.row}>
        <IconGlyph name="bolt" size={14} color={failed ? t.tones.danger.solid : t.colors.textMuted} />
        <Text style={[s.muted, { flex: 1 }]}>{summary}</Text>
        <IconGlyph name={open ? 'chevron-up' : 'chevron-down'} size={16} color={t.colors.textMuted} />
      </Touch>
      {open
        ? c.calls.map((call, i) => {
            const st = CALL_STATUS[call.status];
            const tone = toneColors(t, st.tone);
            return (
              <View key={`${i}-${call.name}`} style={{ gap: 2 }} accessible accessibilityLabel={`${call.name}, ${st.label}${call.detail ? `, ${call.detail}` : ''}`}>
                <View style={s.row}>
                  <IconGlyph name={st.icon} size={13} color={tone.solid} />
                  <Text style={[s.body, { flex: 1, fontFamily: monoFont, fontSize: 13 }]} numberOfLines={1}>
                    {call.name}
                  </Text>
                  <Text style={[s.muted, { color: tone.fg }]}>{st.label}</Text>
                </View>
                {call.detail ? (
                  <Text style={[s.muted, { paddingLeft: 21 }]} numberOfLines={3}>
                    {call.detail}
                  </Text>
                ) : null}
              </View>
            );
          })
        : null}
    </View>
  );
});

// ---- DiffView (reduced: unified diff lines, horizontal scroll) -------------------------------

export type DiffLineKind = 'add' | 'del' | 'hunk' | 'meta' | 'ctx';
export function classifyDiffLine(line: string): DiffLineKind {
  if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ') || line.startsWith('index ')) return 'meta';
  if (line.startsWith('@@')) return 'hunk';
  if (line.startsWith('+')) return 'add';
  if (line.startsWith('-')) return 'del';
  return 'ctx';
}

export const DiffView = memo(function DiffView({ c }: NodeProps<'DiffView'>) {
  const { t, s } = useStyles();
  const lines = c.diff.replace(/\r\n?/g, '\n').split('\n');
  const stats = lines.reduce((acc, l) => {
    const k = classifyDiffLine(l);
    return { add: acc.add + (k === 'add' ? 1 : 0), del: acc.del + (k === 'del' ? 1 : 0) };
  }, { add: 0, del: 0 });
  return (
    <View style={[s.card, { padding: 0, overflow: 'hidden', gap: 0 }]} accessible accessibilityLabel={`${c.filename} 변경: 추가 ${stats.add}줄, 삭제 ${stats.del}줄`}>
      <View style={[s.row, { padding: spacing.sm, backgroundColor: t.colors.surfaceRaised, justifyContent: 'space-between' }]}>
        <Text style={[s.body, { fontFamily: monoFont, fontSize: 13, flexShrink: 1 }]} numberOfLines={1}>
          {c.filename}
        </Text>
        <Text style={s.muted}>
          <Text style={{ color: t.tones.success.fg }}>{`+${stats.add}`}</Text>
          {'  '}
          <Text style={{ color: t.tones.danger.fg }}>{`-${stats.del}`}</Text>
        </Text>
      </View>
      <ScrollView horizontal nestedScrollEnabled>
        <View style={{ minWidth: '100%' }}>
          {lines.map((line, i) => {
            const kind = classifyDiffLine(line);
            const style =
              kind === 'add'
                ? { backgroundColor: t.tones.success.bg, color: t.tones.success.fg }
                : kind === 'del'
                  ? { backgroundColor: t.tones.danger.bg, color: t.tones.danger.fg }
                  : kind === 'hunk'
                    ? { backgroundColor: t.tones.info.bg, color: t.tones.info.fg }
                    : { color: kind === 'meta' ? t.colors.textMuted : t.colors.text };
            return (
              <Text key={i} style={[s.diffLine, style]}>
                {line === '' ? ' ' : line}
              </Text>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
});

// ---- ConfirmAction ----------------------------------------------------------------------------

type Decision = 'idle' | 'armed' | 'sending' | 'approved' | 'rejected' | 'error';

const RISK = {
  low: { tone: 'info', label: '낮은 위험' },
  medium: { tone: 'warning', label: '주의' },
  high: { tone: 'danger', label: '높은 위험' },
} as const;

/**
 * Approval card for risky actions (GUI-9). Nothing is dispatched until the user taps a button:
 * `confirm.approve` / `confirm.reject` go to the host `onAction`. High risk needs a second tap.
 */
export const ConfirmAction = memo(function ConfirmAction({ c }: NodeProps<'ConfirmAction'>) {
  const { t, s } = useStyles();
  const run = useAction(c.id);
  const [decision, setDecision] = useUiState<Decision>(c.id, 'decision', 'idle');
  const [lastError, setLastError] = useState(false);
  const risk = RISK[c.risk];
  const tone = toneColors(t, risk.tone);
  const context = { componentId: c.id, title: c.title, risk: c.risk };

  const send = async (kind: 'approve' | 'reject') => {
    setDecision('sending');
    setLastError(false);
    try {
      await run(makeAction(kind === 'approve' ? 'confirm.approve' : 'confirm.reject', context));
      setDecision(kind === 'approve' ? 'approved' : 'rejected');
    } catch {
      setLastError(true);
      setDecision('error');
    }
  };
  const approve = () => {
    if (c.risk === 'high' && decision !== 'armed') return setDecision('armed');
    void send('approve');
  };

  const finished = decision === 'approved' || decision === 'rejected';
  const busy = decision === 'sending';
  return (
    <View style={[s.card, { backgroundColor: tone.bg, borderColor: tone.border }]} accessibilityRole="alert">
      <View style={s.row}>
        <IconGlyph name={c.risk === 'low' ? 'info' : 'warning'} size={18} color={tone.solid} />
        <Text style={[s.title, { color: tone.fg, flex: 1 }]}>{c.title}</Text>
        <Text style={[s.muted, { color: tone.fg }]}>{risk.label}</Text>
      </View>
      <Text style={[s.body, { color: tone.fg }]}>{c.description}</Text>
      {finished ? (
        <View style={s.row} accessible accessibilityLiveRegion="polite">
          <IconGlyph name={decision === 'approved' ? 'success' : 'close'} size={16} color={tone.solid} />
          <Text style={[s.title, { color: tone.fg }]}>{decision === 'approved' ? '승인했어요' : '거절했어요'}</Text>
        </View>
      ) : (
        <>
          {decision === 'armed' ? (
            <Text style={[s.muted, { color: tone.fg }]} accessibilityLiveRegion="polite">
              되돌릴 수 없는 작업일 수 있어요. 한 번 더 눌러야 실행돼요.
            </Text>
          ) : null}
          {lastError ? (
            <Text style={[s.muted, { color: t.tones.danger.fg }]} accessibilityLiveRegion="polite">
              처리하지 못했어요. 다시 시도해 주세요.
            </Text>
          ) : null}
          <View style={s.btnRow}>
            <Touch
              onPress={() => void send('reject')}
              disabled={busy}
              label={c.cancel}
              style={[s.btn, { backgroundColor: t.colors.surface, borderColor: t.colors.borderStrong }]}
            >
              <Text style={[s.btnText, { color: t.colors.text }]}>{c.cancel}</Text>
            </Touch>
            <Touch
              onPress={approve}
              disabled={busy}
              label={decision === 'armed' ? `${c.confirm}, 한 번 더 눌러 확정` : c.confirm}
              style={[s.btn, { backgroundColor: tone.solid, borderColor: tone.solid }]}
            >
              <Text style={[s.btnText, { color: '#FFFFFF' }]}>{decision === 'armed' ? `${c.confirm} (한 번 더)` : c.confirm}</Text>
            </Touch>
          </View>
        </>
      )}
    </View>
  );
});
