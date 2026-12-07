import { useState, type CSSProperties, type ReactNode } from 'react';
import { isWritableCalendar, type Engine } from '@tarry/shared';
import { EngineKeyField } from '../../components/EngineKeyField';
import { Icon, type IconName } from '../../components/Icon';
import { ProfilePicker } from '../../components/ProfilePicker';
import { RemindersEditor } from '../../components/RemindersEditor';
import { Avatar, Badge, Button, Card, ConfirmDialog, Field, IconButton, Input, PageHeader, Segmented, Select, Switch, errMessage, useToast } from '../../components/ui';
import { useAuth, useCalendar, useCoreStatus, useMockControls, useProfile, useReminders, useSettings, useSubscription } from '../../data/hooks';
import { ENGINE_LABEL } from '../../lib/engines';
import { formatDateKo } from '../../lib/format';
import { useTheme, type ThemePref } from '../../theme/ThemeProvider';
import { ReconnectBanner } from '../calendar/CalendarScreen';
import { PeriodDeleteDialog } from '../chat/PeriodDeleteDialog';
import { CoreSection } from './CoreSection';
import { DevicesSection } from './DevicesSection';

function Section({ icon, title, desc, children, id }: { icon: IconName; title: string; desc?: string; children: ReactNode; id: string }) {
  return (
    <Card className="section" id={id} aria-labelledby={`${id}-h`}>
      <header className="section-head">
        <span className="section-icon"><Icon name={icon} size={18} /></span>
        <div>
          <h2 id={`${id}-h`}>{title}</h2>
          {desc && <p className="muted small">{desc}</p>}
        </div>
      </header>
      {children}
    </Card>
  );
}

const NAV: { id: string; label: string }[] = [
  { id: 's-profile', label: '프로필' },
  { id: 's-devices', label: '기기' },
  { id: 's-engine', label: 'AI 엔진' },
  { id: 's-core', label: 'Core PC' },
  { id: 's-gcal', label: 'Google 캘린더' },
  { id: 's-notify', label: '알림' },
  { id: 's-keys', label: 'API 키' },
  { id: 's-folders', label: '작업 폴더' },
  { id: 's-history', label: '대화 기록' },
  { id: 's-plan', label: '구독' },
  { id: 's-account', label: '계정' },
];

export function SettingsScreen() {
  const core = useCoreStatus();
  const mock = useMockControls();
  const cal = useCalendar();
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return (
    <div className="page">
      <PageHeader title="설정" />
      <div className="settings">
        <nav className="settings-nav" aria-label="설정 바로가기">
          {NAV.map((n) => <button key={n.id} type="button" onClick={() => jump(n.id)}>{n.label}</button>)}
        </nav>
        <div className="settings-main">
          <Section id="s-profile" icon="user" title="프로필" desc="모든 기기에 똑같이 보여요"><ProfileSection /></Section>
          <Section id="s-devices" icon="device" title="연동된 기기" desc="Core Device는 계정마다 한 대예요"><DevicesSection /></Section>
          <Section id="s-engine" icon="sparkle" title="AI 엔진" desc="태리가 답할 때 쓰는 엔진이에요"><EngineSection /></Section>
          {core.isThisDeviceCore && <Section id="s-core" icon="power" title="Core PC" desc="이 PC에서 AI 에이전트가 일하는 방식이에요"><CoreSection /></Section>}
          <Section id="s-gcal" icon="calendar" title="Google 캘린더" desc="태리에 보여줄 캘린더를 골라요"><GoogleCalendars /></Section>
          <Section id="s-notify" icon="bell" title="알림 기본값" desc="마감이나 일정 앞에 이 시간만큼 먼저 알려드려요"><ReminderDefaults /></Section>
          <Section id="s-keys" icon="key" title="엔진 API 키" desc="이 PC의 키체인에만 저장돼요"><ApiKeys /></Section>
          <Section id="s-folders" icon="folder" title="작업 폴더 허용 목록" desc="AI가 파일을 읽고 쓸 수 있는 폴더를 제한해요"><Workspace /></Section>
          <Section id="s-history" icon="clock" title="대화 기록" desc="오래된 메시지를 한 번에 정리해요"><HistorySection /></Section>
          <Section id="s-plan" icon="card" title="구독"><PlanSection /></Section>
          <Section id="s-appearance" icon="sun" title="화면"><Appearance /></Section>
          {mock && (
            <Section id="s-dev" icon="wrench" title="미리보기 도구" desc="목 데이터로 실행 중일 때만 보여요">
              <label className="setting-row">
                <span className="grow"><strong>Core 오프라인 시뮬레이션</strong><span className="muted small" style={{ display: 'block' }}>끄면 채팅 배너와 기억 화면 상태를 확인할 수 있어요</span></span>
                <Switch label="Core 온라인" checked={core.coreOnline} onChange={(v) => mock.setCoreOnline(v)} />
              </label>
              <label className="setting-row">
                <span className="grow"><strong>Google 연결됨</strong></span>
                <Switch label="Google 연결" checked={cal.googleConnected} onChange={(v) => mock.setGoogleConnected(v)} />
              </label>
            </Section>
          )}
          <Section id="s-account" icon="shield" title="계정"><AccountSection /></Section>
        </div>
      </div>
    </div>
  );
}

function GoogleCalendars() {
  const cal = useCalendar();
  const toast = useToast();
  const [syncing, setSyncing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  if (!cal.googleConnected) {
    return <p className="muted small">Google 계정이 아직 연결되지 않았어요. Calendar 탭에서 연결하면 여기서 캘린더를 고를 수 있어요.</p>;
  }
  async function toggle(id: string, v: boolean) {
    setBusyId(id);
    try { await cal.setCalendarSelected(id, v); }
    catch (e) { toast.show(errMessage(e)); }
    finally { setBusyId(null); }
  }
  return (
    <div className="stack">
      <ReconnectBanner />
      {cal.googleEmail && <p className="muted small">{cal.googleEmail} 계정에 연결돼 있어요</p>}
      <ul className="cal-list">
        {cal.calendars.map((c) => (
          <li key={c.calendar_id} className="cal-row">
            <span className="cal-dot" style={c.color ? ({ '--cal-color': c.color } as CSSProperties) : undefined} aria-hidden="true" />
            <span className="cal-name grow truncate" title={c.summary}>{c.is_primary ? '내 캘린더' : c.summary}</span>
            {!isWritableCalendar(c) && <span className="cal-tag">읽기 전용</span>}
            <Switch label={c.summary} checked={c.selected} disabled={c.is_primary || busyId === c.calendar_id} onChange={(v) => void toggle(c.calendar_id, v)} />
          </li>
        ))}
      </ul>
      <div className="row">
        <Button
          icon="refresh"
          loading={syncing}
          onClick={async () => {
            setSyncing(true);
            try { await cal.syncNow(); toast.show('동기화했어요'); }
            catch (e) { toast.show(errMessage(e)); }
            finally { setSyncing(false); }
          }}
        >
          지금 동기화
        </Button>
      </div>
    </div>
  );
}

function EngineSection() {
  const core = useCoreStatus();
  return (
    <div className="setting-row">
      <div className="grow">
        <strong>사용할 엔진</strong>
        <p className="muted small">이 PC에 설치된 엔진만 보여요.</p>
      </div>
      <Select aria-label="AI 엔진" className="select-w" value={core.engine ?? ''} disabled={core.availableEngines.length === 0} onChange={(e) => void core.selectEngine(e.target.value as Engine)}>
        {core.availableEngines.length === 0 && <option value="">설치된 엔진 없음</option>}
        {core.availableEngines.map((e) => <option key={e} value={e}>{ENGINE_LABEL[e]}</option>)}
      </Select>
    </div>
  );
}

function ProfileSection() {
  const { profile, setAgentName, setDisplayName } = useProfile();
  const toast = useToast();
  const [name, setName] = useState(profile?.agent.name ?? '태리');
  const [me, setMe] = useState(profile?.displayName ?? '');
  return (
    <div className="stack-lg">
      <div className="profile-preview">
        <Avatar presetId={profile?.agent.preset_id} imageUrl={profile?.agent.image_url} size={72} alt="" />
        <div className="grow stack">
          <Field label="비서 이름" htmlFor="set-agent-name" hint="기본값은 '태리'예요">
            <div className="row">
              <Input id="set-agent-name" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
              <Button disabled={!name.trim() || name.trim() === profile?.agent.name} onClick={async () => { await setAgentName(name); toast.show('이름을 바꿨어요'); }}>저장</Button>
            </div>
          </Field>
          <Field label="내 이름" htmlFor="set-me">
            <div className="row">
              <Input id="set-me" value={me} maxLength={30} onChange={(e) => setMe(e.target.value)} placeholder={profile?.email ?? ''} />
              <Button disabled={me.trim() === (profile?.displayName ?? '')} onClick={async () => { await setDisplayName(me); toast.show('저장했어요'); }}>저장</Button>
            </div>
          </Field>
        </div>
      </div>
      <ProfilePicker />
    </div>
  );
}

function ReminderDefaults() {
  const rem = useReminders();
  return <RemindersEditor offsets={rem.defaults.offsets_min} onChange={(o) => void rem.setDefaults(o)} />;
}

function ApiKeys() {
  const core = useCoreStatus();
  return (
    <div className="stack-lg">
      {(['claude-code', 'codex'] as const).map((e) => (
        <div key={e} className="stack">
          <div className="row"><strong>{ENGINE_LABEL[e]}</strong>{core.availableEngines.includes(e) ? <Badge tone="success">설치됨</Badge> : <Badge>미설치</Badge>}</div>
          <EngineKeyField engine={e} />
        </div>
      ))}
      <p className="muted small">Ollama는 이 PC에서 직접 실행돼서 키가 필요 없어요.</p>
    </div>
  );
}

function Workspace() {
  const s = useSettings();
  const [path, setPath] = useState('');
  async function add() {
    await s.addWorkspaceFolder(path);
    setPath('');
  }
  return (
    <div className="stack">
      <div className="row">
        <Input aria-label="폴더 경로" className="mono" placeholder="/Users/me/projects" value={path} onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void add(); }} />
        <Button icon="plus" disabled={!path.trim()} onClick={() => void add()}>추가</Button>
      </div>
      {s.workspaceFolders.length === 0 ? (
        <p className="muted small">제한이 없어요. 폴더를 추가하면 AI는 그 폴더 안에서만 작업해요.</p>
      ) : (
        <ul className="cat-list">
          {s.workspaceFolders.map((f) => (
            <li key={f} className="cat-row">
              <Icon name="folder" size={16} />
              <code className="grow mono truncate" title={f}>{f}</code>
              <IconButton icon="trash" label={`${f} 제거`} onClick={() => void s.removeWorkspaceFolder(f)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const PLAN_STATUS = {
  active: { tone: 'success', text: '이용 중' },
  trial: { tone: 'info', text: '무료 체험 중' },
  expired: { tone: 'danger', text: '만료됨' },
} as const;

function PlanSection() {
  const sub = useSubscription();
  if (!sub) return <p className="muted">구독 정보를 불러오는 중이에요</p>;
  const st = PLAN_STATUS[sub.status];
  return (
    <div className="setting-row">
      <div className="grow">
        <div className="row"><strong>Tarry 구독</strong><Badge tone={st.tone}>{st.text}</Badge></div>
        <p className="muted small">{sub.expires_at ? `${formatDateKo(new Date(sub.expires_at), false)}까지${sub.status === 'trial' ? ' 무료로 써 볼 수 있어요' : ''}` : '만료일 없음'}</p>
      </div>
      <Button disabled title="결제는 곧 지원돼요">플랜 관리</Button>
    </div>
  );
}

function Appearance() {
  const { pref, setPref } = useTheme();
  return (
    <Segmented<ThemePref> label="테마" value={pref} onChange={setPref} items={[{ id: 'system', label: '시스템' }, { id: 'light', label: '라이트' }, { id: 'dark', label: '다크' }]} />
  );
}

function AccountSection() {
  const { state, signOut, deleteAccount } = useAuth();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const email = state.status === 'signedIn' ? state.user.email : '';
  return (
    <div className="stack">
      <div className="setting-row">
        <div className="grow"><strong>{email}</strong><p className="muted small">로그인한 계정</p></div>
        <Button icon="logout" onClick={() => void signOut()}>로그아웃</Button>
      </div>
      <div className="setting-row danger-zone">
        <div className="grow"><strong>계정 삭제</strong><p className="muted small">모든 데이터와 R2의 파일, 기억 백업이 지워지고 되돌릴 수 없어요.</p></div>
        <Button variant="danger" onClick={() => setOpen(true)}>계정 삭제</Button>
      </div>
      <ConfirmDialog
        open={open}
        title="정말 계정을 삭제할까요?"
        confirmLabel="영구 삭제"
        message={
          <span className="stack">
            <span>할 일, 북마크, 일정, 채팅, 파일, 기억 백업이 모두 삭제돼요.</span>
            <Input aria-label="삭제 확인" placeholder="확인하려면 '삭제'를 입력하세요" value={text} onChange={(e) => setText(e.target.value)} />
          </span>
        }
        onClose={() => { setOpen(false); setText(''); }}
        onConfirm={async () => { if (text.trim() !== '삭제') throw new Error('확인 문구가 맞지 않아요'); await deleteAccount({ deleteLocalMemory: true }); }}
      />
    </div>
  );
}

function HistorySection() {
  const [open, setOpen] = useState(false);
  return (
    <div className="setting-row">
      <div className="grow">
        <strong>기간별로 지우기</strong>
        <p className="muted small">선택한 기간보다 오래된 메시지를 모든 기기에서 지워요.</p>
      </div>
      <Button variant="ghost" onClick={() => setOpen(true)}>기간 선택</Button>
      <PeriodDeleteDialog open={open} onClose={() => setOpen(false)} />
    </div>
  );
}
