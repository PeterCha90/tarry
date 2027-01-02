import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';
import { isWritableCalendar, type Engine } from '@tarry/shared';
import { EngineKeyField } from '../../components/EngineKeyField';
import { Icon, type IconName } from '../../components/Icon';
import { ProfilePicker } from '../../components/ProfilePicker';
import { RemindersEditor } from '../../components/RemindersEditor';
import { Avatar, Badge, Button, Card, ConfirmDialog, Field, IconButton, Input, PageHeader, Segmented, Select, Switch, errMessage, useToast } from '../../components/ui';
import { connectGoogleWithMail, useAuth, useModels, useCalendar, useCoreStatus, useGmail, useMockControls, useUsage, useProfile, useReminders, useSettings } from '../../data/hooks';
import type { EngineOptionPatch } from '../../data/ports';
import { useNative } from '../../data/provider';
import { ENGINE_LABEL } from '../../lib/engines';
import { useAppLanguage } from '../../i18n/LanguageProvider';
import { defaultAgentName, type Lang } from '../../i18n';
import { useTheme, type ThemePref } from '../../theme/ThemeProvider';
import { ReconnectBanner } from '../calendar/CalendarScreen';
import { PeriodDeleteDialog } from '../chat/PeriodDeleteDialog';
import { useAppUpdate } from '../../lib/appUpdate';
import { SUPPORT_URL } from '../../lib/support';
import { formatDate, formatTime } from '../../lib/format';
import { AiSection } from './AiSection';
import { GeneralSection } from './GeneralSection';
import { PetSection } from './PetSection';
import { NoticesSection } from './NoticesSection';
import { ModelSelect } from './ModelSelect';
import { CoreSection } from './CoreSection';
import { DevicesSection } from './DevicesSection';
import { SkillsSection } from './SkillsSection';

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

const NAV = [
  { id: 's-ai', label: 'settings.nav.ai' },
  { id: 's-profile', label: 'settings.nav.profile' },
  { id: 's-pet', label: 'settings.pet.title' },
  { id: 's-devices', label: 'settings.nav.devices' },
  { id: 's-engine', label: 'settings.nav.engine' },
  { id: 's-core', label: 'settings.nav.core' },
  { id: 's-skills', label: 'settings.nav.skills' },
  { id: 's-gcal', label: 'settings.nav.gcal' },
  { id: 's-gmail', label: 'settings.nav.gmail' },
  { id: 's-general', label: 'settings.nav.general' },
  { id: 's-notify', label: 'settings.nav.notify' },
  { id: 's-keys', label: 'settings.nav.keys' },
  { id: 's-folders', label: 'settings.nav.folders' },
  { id: 's-history', label: 'settings.nav.history' },
  { id: 's-language', label: 'settings.nav.language' },
  { id: 's-account', label: 'settings.nav.account' },
] as const;

/** Shown only with AI on; the `here` ones only on the PC that runs it. */
const AI_SECTIONS: Record<string, 'account' | 'here'> = {
  's-engine': 'here', 's-core': 'here', 's-skills': 'here',
  // the API keys, the work folders and the Gmail key live on the PC that runs AI
  's-gmail': 'here', 's-keys': 'here', 's-folders': 'here', 's-history': 'account',
};

export function SettingsScreen() {
  const { t } = useTranslation();
  const core = useCoreStatus();
  const mock = useMockControls();
  const cal = useCalendar();
  const gmail = useGmail();
  const aiOn = core.aiEnabled === true;
  const aiHere = aiOn && core.isThisDeviceCore;
  const shown = (id: string) => !AI_SECTIONS[id] || (AI_SECTIONS[id] === 'here' ? aiHere : aiOn);
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  // coming back from a page one level down (e.g. "found on this computer"): land on the section it belongs to
  const returnTo = (useLocation().state as { section?: string } | null)?.section;
  useEffect(() => {
    if (returnTo) document.getElementById(returnTo)?.scrollIntoView?.({ block: 'start' });
  }, [returnTo, aiHere]);
  return (
    <div className="page">
      <PageHeader title={t('nav.settings')} />
      <div className="settings">
        <nav className="settings-nav" aria-label={t('settings.shortcuts')}>
          {NAV.filter((n) => shown(n.id)).map((n) => <button key={n.id} type="button" onClick={() => jump(n.id)}>{t(n.label)}</button>)}
        </nav>
        <div className="settings-main">
          <Section id="s-ai" icon="sparkle" title={t('settings.ai.title')} desc={t('settings.ai.desc')}><AiSection /></Section>
          <Section id="s-profile" icon="user" title={t('settings.profile.title')} desc={t('settings.profile.desc')}><ProfileSection /></Section>
          <Section id="s-pet" icon="heart" title={t('settings.pet.title')}><PetSection /></Section>
          <Section id="s-devices" icon="device" title={t('settings.devices.title')}><DevicesSection /></Section>
          {aiHere && <Section id="s-engine" icon="sparkle" title={t('settings.engine.title')} desc={t('settings.engine.desc')}><EngineSection /></Section>}
          {aiHere && <Section id="s-core" icon="power" title={t('settings.core.title')} desc={t('settings.core.desc')}><CoreSection /></Section>}
          {aiHere && <Section id="s-skills" icon="sparkle" title={t('settings.skills.title')} desc={t('settings.skills.desc')}><SkillsSection /></Section>}
          <Section id="s-gcal" icon="calendar" title={t('settings.gcal.title')} desc={t('settings.gcal.desc')}><GoogleCalendars gmail={gmail} /></Section>
          {aiHere && <Section id="s-gmail" icon="send" title={t('settings.gmail.title')} desc={t('settings.gmail.desc')}><GmailSection gmail={gmail} /></Section>}
          <Section id="s-general" icon="power" title={t('settings.general.title')}><GeneralSection /></Section>
          <Section id="s-notify" icon="bell" title={t('settings.notify.title')} desc={t('settings.notify.desc')}><ReminderDefaults /></Section>
          {aiHere && <Section id="s-keys" icon="key" title={t('settings.keys.title')} desc={t('settings.keys.desc')}><ApiKeys /></Section>}
          {aiHere && <Section id="s-folders" icon="folder" title={t('settings.folders.title')} desc={t('settings.folders.desc')}><Workspace /></Section>}
          {aiOn && <Section id="s-history" icon="clock" title={t('settings.history.title')} desc={t('settings.history.desc')}><HistorySection /></Section>}
          <Section id="s-appearance" icon="sun" title={t('settings.appearance.title')}><Appearance /></Section>
          <Section id="s-language" icon="globe" title="언어 / Language"><LanguageSection /></Section>
          <Section id="s-version" icon="download" title={t('settings.version.title')}><VersionSection /></Section>
          {mock && (
            <Section id="s-dev" icon="wrench" title={t('settings.dev.title')} desc={t('settings.dev.desc')}>
              <label className="setting-row">
                <span className="grow"><strong>{t('settings.dev.offlineSim')}</strong><span className="muted small" style={{ display: 'block' }}>{t('settings.dev.offlineSimHint')}</span></span>
                <Switch label={t('settings.dev.coreOnline')} checked={core.coreOnline} onChange={(v) => mock.setCoreOnline(v)} />
              </label>
              <label className="setting-row">
                <span className="grow"><strong>{t('settings.dev.googleConnected')}</strong></span>
                <Switch label={t('settings.dev.googleSwitch')} checked={cal.googleConnected} onChange={(v) => mock.setGoogleConnected(v)} />
              </label>
            </Section>
          )}
          <Section id="s-notices" icon="book-open" title={t('settings.notices.title')}><NoticesSection /></Section>
          <Section id="s-support" icon="heart" title={t('settings.support.title')} desc={t('settings.support.desc')}><SupportSection /></Section>
          <Section id="s-account" icon="shield" title={t('settings.account.title')}><AccountSection /></Section>
        </div>
      </div>
    </div>
  );
}

function GoogleCalendars({ gmail }: { gmail: ReturnType<typeof useGmail> }) {
  const { t } = useTranslation();
  const cal = useCalendar();
  const core = useCoreStatus();
  const aiHere = core.aiEnabled === true && core.isThisDeviceCore;
  const toast = useToast();
  const [syncing, setSyncing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  if (!cal.googleConnected) {
    const connect = async () => {
      setConnecting(true);
      try {
        // Gmail is an AI feature of the PC that runs it: anywhere else only the calendar is asked for
        const mail = aiHere ? await connectGoogleWithMail(cal, gmail) : (await cal.connectGoogle(), 'skipped');
        toast.show(t(mail === 'started' ? 'calendar.connectedMailNext' : mail === 'failed' ? 'calendar.connectedMailFailed' : 'calendar.connected'));
      } catch (e) { toast.show(errMessage(e), 'danger'); }
      finally { setConnecting(false); }
    };
    return (
      <div className="stack">
        <p className="muted small">{t(aiHere ? 'settings.gcal.notConnected' : 'settings.gcal.notConnectedNoAi')}</p>
        <div className="row"><Button variant="primary" icon="calendar" loading={connecting} onClick={() => void connect()}>{t('settings.gcal.connect')}</Button></div>
      </div>
    );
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
      {cal.googleEmail && <p className="muted small">{t('settings.gcal.connectedAs', { email: cal.googleEmail })}</p>}
      <ul className="cal-list">
        {cal.calendars.map((c) => (
          <li key={c.calendar_id} className="cal-row">
            <span className="cal-dot" style={c.color ? ({ '--cal-color': c.color } as CSSProperties) : undefined} aria-hidden="true" />
            <span className="cal-name grow truncate" title={c.summary}>{c.is_primary ? t('calendar.myCalendar') : c.summary}</span>
            {!isWritableCalendar(c) && <span className="cal-tag">{t('settings.gcal.readOnly')}</span>}
            <Switch label={c.summary} checked={c.selected} disabled={busyId === c.calendar_id} onChange={(v) => void toggle(c.calendar_id, v)} />
          </li>
        ))}
      </ul>
      {cal.calendars.some((c) => c.is_primary && !c.selected) && <p className="muted small">{t('settings.gcal.primaryOffHint')}</p>}
      <div className="row">
        <Button
          icon="refresh"
          loading={syncing}
          onClick={async () => {
            setSyncing(true);
            try { await cal.syncNow(); toast.show(t('settings.gcal.synced')); }
            catch (e) { toast.show(errMessage(e)); }
            finally { setSyncing(false); }
          }}
        >
          {t('settings.gcal.syncNow')}
        </Button>
      </div>
    </div>
  );
}

function GmailSection({ gmail }: { gmail: ReturnType<typeof useGmail> }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const { status, waiting, timedOut } = gmail;
  if (status === undefined || status === null) {
    return <p className="muted small">{status === null ? t('settings.gmail.unavailable') : t('common.loading')}</p>;
  }
  if (!status.configured) {
    return <p className="muted small">{t('settings.gmail.notReady')}</p>;
  }
  const start = async () => {
    try { await gmail.connect(); }
    catch (e) { toast.show(errMessage(e), 'danger'); }
  };
  const waitingRow = (
    <div className="stack">
      <p className="muted small" role="status">{t('settings.gmail.waiting')}</p>
      <div className="row"><Button variant="ghost" onClick={gmail.cancel}>{t('settings.gmail.cancel')}</Button></div>
    </div>
  );
  const privacy = <p className="muted small">{t('settings.gmail.privacy')}</p>;
  if (status.connected && status.needsReconnect) {
    return (
      <div className="stack">
        <p className="small" role="alert">{t('settings.gmail.reconnectBody', { email: status.email ?? '' })}</p>
        {waiting ? waitingRow : <div className="row"><Button variant="primary" icon="refresh" onClick={() => void start()}>{t('settings.gmail.reconnect')}</Button></div>}
        {timedOut && <p className="muted small">{t('settings.gmail.timedOut')}</p>}
      </div>
    );
  }
  if (status.connected) {
    return (
      <div className="stack">
        <p className="muted small">{t('settings.gmail.connectedAs', { email: status.email ?? '' })}</p>
        {privacy}
        <div className="row"><Button variant="danger" onClick={() => setConfirm(true)}>{t('settings.gmail.disconnect')}</Button></div>
        <ConfirmDialog
          open={confirm}
          title={t('settings.gmail.confirmTitle')}
          message={t('settings.gmail.confirmBody')}
          confirmLabel={t('settings.gmail.disconnect')}
          onConfirm={() => gmail.disconnect()}
          onClose={() => setConfirm(false)}
        />
      </div>
    );
  }
  return (
    <div className="stack">
      <p className="muted small">{t('settings.gmail.explain')}</p>
      {privacy}
      {waiting ? waitingRow : <div className="row"><Button variant="primary" icon="send" onClick={() => void start()}>{t('settings.gmail.connect')}</Button></div>}
      {timedOut && <p className="muted small">{t('settings.gmail.timedOut')}</p>}
    </div>
  );
}

function EngineSection() {
  const { t } = useTranslation();
  const core = useCoreStatus();
  const s = useSettings();
  const toast = useToast();
  return (
    <>
      <div className="setting-row">
        <div className="grow">
          <strong>{t('settings.engine.use')}</strong>
          <p className="muted small">{t('settings.engine.installedOnly')}</p>
        </div>
        <Select aria-label={t('settings.engine.title')} className="select-w" value={core.engine ?? ''} disabled={core.availableEngines.length === 0} onChange={(e) => void core.selectEngine(e.target.value as Engine)}>
          {core.availableEngines.length === 0 && <option value="">{t('settings.engine.none')}</option>}
          {core.availableEngines.map((e) => <option key={e} value={e}>{ENGINE_LABEL[e]}</option>)}
        </Select>
      </div>
      {core.engine && <EngineOptionRows key={core.engine} engine={core.engine} />}
      <div className="setting-row">
        <div className="grow">
          <strong>{t('settings.engine.allowWrites')}</strong>
          <p className="muted small">{t('settings.engine.allowWritesHint')}</p>
        </div>
        <Switch label={t('settings.engine.allowWrites')} checked={s.allowWrites} onChange={(v) => void s.setAllowWrites(v).catch((e) => toast.show(errMessage(e), 'danger'))} />
      </div>
      <UsageBlock />
    </>
  );
}

type ThinkingLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'on' | 'off';
const THINKING_LEVELS: Record<Engine, readonly ThinkingLevel[]> = {
  'claude-code': ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['low', 'medium', 'high'],
  ollama: ['on', 'off'],
};

/** Models per task and thinking level of the engine in use. Empty means the engine's own default. */
function EngineOptionRows({ engine }: { engine: Engine }) {
  const { t } = useTranslation();
  const s = useSettings();
  const toast = useToast();
  const { catalog, refresh } = useModels();
  const saved = s.engineOptions[engine] ?? {};
  const set = (patch: EngineOptionPatch) => void s.setEngineOption(engine, patch).catch((e) => toast.show(errMessage(e), 'danger'));
  const fetchedAt = catalog[engine]?.fetchedAt;
  const checked = fetchedAt && !Number.isNaN(Date.parse(fetchedAt)) ? new Date(fetchedAt) : null;
  return (
    <>
      <ModelSelect engine={engine} slot="chat" value={saved.model} onChange={(v) => set({ model: v })} />
      {/* Ollama keeps its single model: it has no separate background models */}
      {engine !== 'ollama' && <ModelSelect engine={engine} slot="wiki" value={saved.wikiModel} onChange={(v) => set({ wikiModel: v })} />}
      {engine !== 'ollama' && <ModelSelect engine={engine} slot="light" value={saved.lightModel} onChange={(v) => set({ lightModel: v })} />}
      <div className="setting-row">
        <div className="grow">
          {checked && <p className="muted small">{t('settings.engine.modelsUpdated', { when: `${formatDate(checked, false)} ${formatTime(checked)}` })}</p>}
        </div>
        <Button variant="ghost" icon="refresh" onClick={() => void refresh().catch((e) => toast.show(errMessage(e), 'danger'))}>{t('settings.engine.refreshModels')}</Button>
      </div>
      <div className="setting-row">
        <div className="grow">
          <strong>{t('settings.engine.thinking')}</strong>
          <p className="muted small">{t('settings.engine.thinkingHint')}</p>
        </div>
        <Select aria-label={t('settings.engine.thinking')} className="select-w" value={saved.thinking ?? ''} onChange={(e) => set({ thinking: e.target.value || null })}>
          <option value="">{t('settings.engine.default')}</option>
          {THINKING_LEVELS[engine].map((v) => <option key={v} value={v}>{t(`settings.engine.levels.${v}`)}</option>)}
        </Select>
      </div>
    </>
  );
}

const usd = (v: number): string => (v > 0 && v < 0.01 ? '<$0.01' : `$${v.toFixed(2)}`);
const compact = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${Math.round(n / 1_000)}K` : String(n));

function UsageBlock() {
  const { t } = useTranslation();
  const { usage, refresh } = useUsage();
  const head = (
    <div className="setting-row">
      <div className="grow">
        <strong>{t('settings.usage.title')}</strong>
        <p className="muted small">{t('settings.usage.hint')}</p>
      </div>
      <Button variant="ghost" icon="refresh" onClick={() => void refresh()}>{t('settings.usage.refresh')}</Button>
    </div>
  );
  if (!usage) return <>{head}<p className="muted small">{usage === null ? t('settings.usage.unavailable') : t('common.loading')}</p></>;
  const spans = [['today', usage.today], ['last7', usage.last7], ['last30', usage.last30]] as const;
  const total = usage.last30.costUsd;
  return (
    <>
      {head}
      <div className="usage-spans" data-testid="usage-spans">
        {spans.map(([key, v]) => (
          <div key={key} className="usage-span">
            <span className="muted small">{t(`settings.usage.${key}`)}</span>
            <strong>{usd(v.costUsd)}</strong>
            <span className="muted small">{t('settings.usage.tokens', { n: compact(v.tokens) })}</span>
          </div>
        ))}
      </div>
      {usage.byKind.length === 0 ? <p className="muted small">{t('settings.usage.empty')}</p> : (
        <ul className="usage-kinds" aria-label={t('settings.usage.byKind')}>
          {usage.byKind.map((k) => (
            <li key={k.kind}>
              <span className="grow">{t(`settings.usage.kind.${k.kind}`)}</span>
              <span className="muted small">{t('settings.usage.runs', { n: k.runs })}</span>
              <span className="muted small">{t('settings.usage.tokens', { n: compact(k.tokens) })}</span>
              <strong>{usd(k.costUsd)}</strong>
              <span className="muted small usage-share">{total > 0 ? `${Math.round((k.costUsd / total) * 100)}%` : ''}</span>
            </li>
          ))}
        </ul>
      )}
      {usage.unpricedRuns > 0 && <p className="muted small">{t('settings.usage.unpriced', { n: usage.unpricedRuns })}</p>}
    </>
  );
}

function ProfileSection() {
  const { t } = useTranslation();
  const { profile, setAgentName, setDisplayName } = useProfile();
  const toast = useToast();
  const [name, setName] = useState(profile?.agent.name ?? defaultAgentName());
  const [me, setMe] = useState(profile?.displayName ?? '');
  return (
    <div className="stack-lg">
      <div className="profile-preview">
        <Avatar presetId={profile?.agent.preset_id} size={72} alt="" />
        <div className="grow stack">
          <Field label={t('onboarding.profile.nameLabel')} htmlFor="set-agent-name" hint={t('settings.profile.nameHint', { name: defaultAgentName() })}>
            <div className="row">
              <Input id="set-agent-name" value={name} maxLength={20} onChange={(e) => setName(e.target.value)} />
              <Button disabled={!name.trim() || name.trim() === profile?.agent.name} onClick={async () => { await setAgentName(name); toast.show(t('settings.profile.nameChanged')); }}>{t('common.save')}</Button>
            </div>
          </Field>
          <Field label={t('settings.profile.myName')} htmlFor="set-me">
            <div className="row">
              <Input id="set-me" value={me} maxLength={30} onChange={(e) => setMe(e.target.value)} placeholder={profile?.email ?? ''} />
              <Button disabled={me.trim() === (profile?.displayName ?? '')} onClick={async () => { await setDisplayName(me); toast.show(t('common.saved')); }}>{t('common.save')}</Button>
            </div>
          </Field>
        </div>
      </div>
      <ProfilePicker />
    </div>
  );
}

function ReminderDefaults() {
  const { t } = useTranslation();
  const rem = useReminders();
  const native = useNative();
  return (
    <div className="stack">
      <RemindersEditor offsets={rem.defaults.offsets_min} onChange={(o) => void rem.setDefaults(o)} />
      {/* the one way to see that this computer is allowed to show Tarry's notifications at all */}
      <div className="row">
        <Button variant="secondary" icon="bell" onClick={() => void native.notify(t('settings.notify.testTitle'), t('settings.notify.testBody')).catch(() => undefined)}>
          {t('settings.notify.test')}
        </Button>
        <span className="muted small">{t('settings.notify.testHint')}</span>
      </div>
    </div>
  );
}

function ApiKeys() {
  const { t } = useTranslation();
  const core = useCoreStatus();
  return (
    <div className="stack-lg">
      {(['claude-code', 'codex'] as const).map((e) => (
        <div key={e} className="stack">
          <div className="row"><strong>{ENGINE_LABEL[e]}</strong>{core.availableEngines.includes(e) ? <Badge tone="success">{t('onboarding.engines.installed')}</Badge> : <Badge>{t('settings.keys.notInstalled')}</Badge>}</div>
          <EngineKeyField engine={e} />
        </div>
      ))}
    </div>
  );
}

function Workspace() {
  const { t } = useTranslation();
  const s = useSettings();
  const [path, setPath] = useState('');
  async function add() {
    await s.addWorkspaceFolder(path);
    setPath('');
  }
  return (
    <div className="stack">
      <div className="row">
        <Input aria-label={t('settings.folders.path')} className="mono" placeholder="/Users/me/projects" value={path} onChange={(e) => setPath(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void add(); }} />
        <Button icon="plus" disabled={!path.trim()} onClick={() => void add()}>{t('common.add')}</Button>
      </div>
      {s.workspaceFolders.length === 0 ? (
        <p className="muted small">{t('settings.folders.empty')}</p>
      ) : (
        <ul className="cat-list">
          {s.workspaceFolders.map((f) => (
            <li key={f} className="cat-row">
              <Icon name="folder" size={16} />
              <code className="grow mono truncate" title={f}>{f}</code>
              <IconButton icon="trash" label={t('settings.folders.remove', { path: f })} onClick={() => void s.removeWorkspaceFolder(f)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Appearance() {
  const { t } = useTranslation();
  const { pref, setPref } = useTheme();
  return (
    <Segmented<ThemePref> label={t('settings.appearance.theme')} value={pref} onChange={setPref} items={[{ id: 'system', label: t('settings.appearance.system') }, { id: 'light', label: t('settings.appearance.light') }, { id: 'dark', label: t('settings.appearance.dark') }]} />
  );
}

function AccountSection() {
  const { t } = useTranslation();
  const { state, signOut, deleteAccount } = useAuth();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const core = useCoreStatus();
  const aiHere = core.aiEnabled === true && core.isThisDeviceCore;
  const email = state.status === 'signedIn' ? state.user.email : '';
  return (
    <div className="stack">
      <div className="setting-row">
        <div className="grow"><strong>{email}</strong><p className="muted small">{t('settings.account.signedInAs')}</p></div>
        <Button icon="logout" onClick={() => void signOut()}>{t('shell.signOut')}</Button>
      </div>
      {aiHere && <p className="muted small">{t('settings.account.signOutTurnsOffAi')}</p>}
      <div className="setting-row danger-zone">
        <div className="grow"><strong>{t('settings.account.delete')}</strong><p className="muted small">{t('settings.account.deleteHint')}</p></div>
        <Button variant="danger" onClick={() => setOpen(true)}>{t('settings.account.delete')}</Button>
      </div>
      <ConfirmDialog
        open={open}
        title={t('settings.account.confirmTitle')}
        confirmLabel={t('settings.account.confirmLabel')}
        message={
          <span className="stack">
            <span>{t('settings.account.confirmBody')}</span>
            <Input aria-label={t('settings.account.confirmField')} placeholder={t('settings.account.confirmPlaceholder', { phrase: t('settings.account.phrase') })} value={text} onChange={(e) => setText(e.target.value)} />
          </span>
        }
        onClose={() => { setOpen(false); setText(''); }}
        onConfirm={async () => { if (text.trim().toLowerCase() !== t('settings.account.phrase').toLowerCase()) throw new Error(t('settings.account.phraseMismatch')); await deleteAccount({ deleteLocalMemory: true }); }}
      />
    </div>
  );
}

function HistorySection() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div className="setting-row">
      <div className="grow">
        <strong>{t('periodDelete.title')}</strong>
        <p className="muted small">{t('settings.history.hint')}</p>
      </div>
      <Button variant="ghost" onClick={() => setOpen(true)}>{t('settings.history.choose')}</Button>
      <PeriodDeleteDialog open={open} onClose={() => setOpen(false)} />
    </div>
  );
}

/** A tip for the developer: opens the Buy Me a Coffee page in the browser. Nothing in the app depends on it. */
function SupportSection() {
  const { t } = useTranslation();
  const native = useNative();
  const toast = useToast();
  return (
    <div className="setting-row">
      <div className="grow">
        <strong>{t('settings.support.hintFree')}</strong>
      </div>
      <Button variant="primary" icon="coffee" onClick={() => void native.openExternal(SUPPORT_URL).catch((e) => toast.show(errMessage(e), 'danger'))}>
        {t('settings.support.button')}
      </Button>
    </div>
  );
}

/** The app's version, whether a newer one is out, and the button that installs it. */
function VersionSection() {
  const { t } = useTranslation();
  const toast = useToast();
  const { state, updater } = useAppUpdate();
  const [checking, setChecking] = useState(false);
  const update = state.available;
  const working = state.phase === 'downloading' || state.phase === 'installing';
  const percent = state.progress === null ? null : Math.round(state.progress * 100);
  // the version is asked for with the first check: opening Settings should not wait for the timer
  useEffect(() => {
    if (updater.getSnapshot().status === 'idle') void updater.check();
  }, [updater]);
  const checkNow = async () => {
    setChecking(true);
    const next = await updater.check();
    setChecking(false);
    if (next.status === 'failed') toast.show(t('update.checkFailed'), 'danger');
    else if (!next.available) toast.show(t('update.latest'));
  };
  const hint =
    state.phase === 'installing' ? t('update.installing')
    : state.phase === 'downloading' ? (percent === null ? t('update.downloading') : t('update.downloadingPercent', { percent }))
    : state.phase === 'failed' ? t('update.failed')
    : update ? t('update.available', { version: update.version })
    : state.status === 'ok' ? t('update.latest')
    : t('settings.version.hint');
  return (
    <div className="setting-row">
      <div className="grow">
        <strong>{t('settings.version.current', { version: state.current ?? '…' })}</strong>
        <p className="muted small" role="status">{hint}</p>
        {update?.notes && !working ? <p className="small update-notes">{update.notes}</p> : null}
        {update && !working ? <p className="muted small">{t('update.restartHint')}</p> : null}
      </div>
      {update ? (
        <Button variant="primary" loading={working} onClick={() => void updater.install()}>{state.phase === 'failed' ? t('update.retry') : t('update.now')}</Button>
      ) : (
        <Button variant="ghost" loading={checking} onClick={() => void checkNow()}>{t('update.check')}</Button>
      )}
    </div>
  );
}

const LANGUAGE_OPTIONS: { id: Lang; label: string }[] = [
  { id: 'ko', label: '한국어' },
  { id: 'en', label: 'English' },
];

/** App language (also the language the assistant replies in). Applies instantly and syncs to the account. */
function LanguageSection() {
  const { t } = useTranslation();
  const { language, setLanguage } = useAppLanguage();
  const toast = useToast();
  return (
    <div className="setting-row">
      <div className="grow">
        <strong>{t('settings.language.label')}</strong>
        <p className="muted small">{t('settings.language.hint')}</p>
      </div>
      <Segmented<Lang>
        label="언어 / Language"
        value={language}
        onChange={(l) => void setLanguage(l).catch((e) => toast.show(errMessage(e), 'danger'))}
        items={LANGUAGE_OPTIONS}
      />
    </div>
  );
}
