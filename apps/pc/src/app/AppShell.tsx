import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { NavLink, Outlet } from 'react-router';
import { usePersistentFlag } from '../lib/usePersistentFlag';
import { useColumnWidth } from '../lib/useColumnWidth';
import { ResizeHandle } from '../components/ResizeHandle';
import { Icon, type IconName } from '../components/Icon';
import { Avatar, IconButton } from '../components/ui';
import { UpdateCard } from '../components/UpdateCard';
import { useAuth, useCoreStatus, useProfile } from '../data/hooks';
import { defaultAgentName } from '../i18n';
import { useTheme } from '../theme/ThemeProvider';

const NAV = [
  { to: '/chat', label: 'nav.chat', icon: 'chat', ai: true },
  { to: '/todo', label: 'nav.todo', icon: 'todo' },
  { to: '/calendar', label: 'nav.calendar', icon: 'calendar' },
  { to: '/notepad', label: 'nav.notepad', icon: 'edit' },
  { to: '/storage', label: 'nav.storage', icon: 'folder' },
  { to: '/bookmark', label: 'nav.bookmark', icon: 'bookmark' },
  { to: '/memory', label: 'nav.memory', icon: 'memory', ai: true },
  { to: '/settings', label: 'nav.settings', icon: 'settings' },
] as const satisfies readonly { to: string; label: string; icon: IconName; ai?: boolean }[];

/** The face of the app itself, shown while there is no assistant to show. */
const APP_DOG_ID = 'dog-03';

export const SIDEBAR_COLLAPSED_KEY = 'tarry.pc.sidebarCollapsed';
export const SIDEBAR_WIDTH_KEY = 'tarry.pc.sidebarWidth';
const SIDEBAR_DEFAULT_W = 232;
const SIDEBAR_LIMITS = { min: 200, max: 320 };

export function AppShell() {
  const { t } = useTranslation();
  const { profile } = useProfile();
  const core = useCoreStatus();
  const ai = core.aiEnabled === true;
  const { state, signOut } = useAuth();
  const { theme, setPref } = useTheme();
  const [collapsed, setCollapsed] = usePersistentFlag(SIDEBAR_COLLAPSED_KEY, false);
  const [sidebarW, setSidebarW] = useColumnWidth(SIDEBAR_WIDTH_KEY, SIDEBAR_DEFAULT_W, SIDEBAR_LIMITS);
  const email = state.status === 'signedIn' ? state.user.email : '';
  return (
    <div className="shell" data-sidebar={collapsed ? 'collapsed' : 'expanded'} style={{ '--sidebar-w': `${sidebarW}px` } as CSSProperties}>
      <aside className="sidebar" aria-label={t('shell.mainMenu')} id="app-sidebar">
        <div className="brand">
          <Avatar presetId={ai ? profile?.agent.preset_id : APP_DOG_ID} size={36} alt="" />
          <div className="brand-text">
            <strong>{(ai ? profile?.agent.name : null) ?? defaultAgentName()}</strong>
            {ai && <span className="muted small">{t('shell.myAssistant')}</span>}
          </div>
          <IconButton
            icon={collapsed ? 'chevron-right' : 'chevron-left'}
            label={collapsed ? t('shell.sidebarExpand') : t('shell.sidebarCollapse')}
            aria-expanded={!collapsed}
            aria-controls="app-sidebar"
            className="sidebar-toggle"
            onClick={() => setCollapsed(!collapsed)}
          />
        </div>
        <nav className="nav">
          {NAV.filter((n) => ai || !('ai' in n)).map((n) => (
            <NavLink key={n.to} to={n.to} aria-label={collapsed ? t(n.label) : undefined} title={collapsed ? t(n.label) : undefined} className={({ isActive }) => `nav-item${isActive ? ' nav-active' : ''}`}>
              <Icon name={n.icon} size={19} />
              <span>{t(n.label)}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <UpdateCard collapsed={collapsed} />
          <div className="user-row">
            <div className="grow truncate small muted" title={email}>{email}</div>
            <button type="button" className="icon-btn" aria-label={theme === 'dark' ? t('shell.toLight') : t('shell.toDark')} title={t('shell.themeToggle')} onClick={() => setPref(theme === 'dark' ? 'light' : 'dark')}>
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
            </button>
            <button type="button" className="icon-btn" aria-label={t('shell.signOut')} title={ai && core.isThisDeviceCore ? t('settings.account.signOutTurnsOffAi') : t('shell.signOut')} onClick={() => void signOut()}>
              <Icon name="logout" size={16} />
            </button>
          </div>
        </div>
      </aside>
      {!collapsed && (
        <ResizeHandle
          edge="right-of-left-column"
          label={t('shell.sidebarWidth')}
          value={sidebarW}
          fallback={SIDEBAR_DEFAULT_W}
          min={SIDEBAR_LIMITS.min}
          max={SIDEBAR_LIMITS.max}
          onChange={setSidebarW}
          className="col-resize-sidebar"
        />
      )}
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}
