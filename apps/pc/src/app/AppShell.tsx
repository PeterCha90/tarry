import type { CSSProperties } from 'react';
import { NavLink, Outlet } from 'react-router';
import { usePersistentFlag } from '../lib/usePersistentFlag';
import { useColumnWidth } from '../lib/useColumnWidth';
import { ResizeHandle } from '../components/ResizeHandle';
import { Icon, type IconName } from '../components/Icon';
import { Avatar, IconButton, StatusDot } from '../components/ui';
import { useAuth, useCoreStatus, useProfile } from '../data/hooks';
import { useTheme } from '../theme/ThemeProvider';

const NAV: { to: string; label: string; icon: IconName }[] = [
  { to: '/chat', label: '채팅', icon: 'chat' },
  { to: '/todo', label: 'Todo', icon: 'todo' },
  { to: '/bookmark', label: 'Bookmark', icon: 'bookmark' },
  { to: '/calendar', label: 'Calendar', icon: 'calendar' },
  { to: '/memory', label: '기억', icon: 'memory' },
  { to: '/settings', label: '설정', icon: 'settings' },
];

export const SIDEBAR_COLLAPSED_KEY = 'tarry.pc.sidebarCollapsed';
export const SIDEBAR_WIDTH_KEY = 'tarry.pc.sidebarWidth';
const SIDEBAR_DEFAULT_W = 232;
const SIDEBAR_LIMITS = { min: 200, max: 320 };

export function CoreStatusBadge() {
  const core = useCoreStatus();
  const status = !core.registered ? 'error' : core.coreOnline ? 'online' : 'offline';
  const label = !core.registered ? 'Core 없음' : core.coreOnline ? 'Core 온라인' : 'Core 오프라인';
  const sub = core.queueLength > 0 ? `대기 중 ${core.queueLength}건` : core.coreDeviceName;
  return (
    <div className="core-badge" role="status" aria-label={label} data-status={status}>
      <StatusDot status={status} />
      <div className="core-badge-text">
        <strong>{label}</strong>
        {sub && <span className="muted truncate">{sub}</span>}
      </div>
    </div>
  );
}

export function AppShell() {
  const { profile } = useProfile();
  const { state, signOut } = useAuth();
  const { theme, setPref } = useTheme();
  const [collapsed, setCollapsed] = usePersistentFlag(SIDEBAR_COLLAPSED_KEY, false);
  const [sidebarW, setSidebarW] = useColumnWidth(SIDEBAR_WIDTH_KEY, SIDEBAR_DEFAULT_W, SIDEBAR_LIMITS);
  const email = state.status === 'signedIn' ? state.user.email : '';
  return (
    <div className="shell" data-sidebar={collapsed ? 'collapsed' : 'expanded'} style={{ '--sidebar-w': `${sidebarW}px` } as CSSProperties}>
      <aside className="sidebar" aria-label="주 메뉴" id="app-sidebar">
        <div className="brand">
          <Avatar presetId={profile?.agent.preset_id} imageUrl={profile?.agent.image_url} size={36} alt="" />
          <div className="brand-text">
            <strong>{profile?.agent.name ?? '태리'}</strong>
            <span className="muted small">내 비서</span>
          </div>
          <IconButton
            icon={collapsed ? 'chevron-right' : 'chevron-left'}
            label={collapsed ? '사이드바 펼치기' : '사이드바 접기'}
            aria-expanded={!collapsed}
            aria-controls="app-sidebar"
            className="sidebar-toggle"
            onClick={() => setCollapsed(!collapsed)}
          />
        </div>
        <nav className="nav">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} aria-label={collapsed ? n.label : undefined} title={collapsed ? n.label : undefined} className={({ isActive }) => `nav-item${isActive ? ' nav-active' : ''}`}>
              <Icon name={n.icon} size={19} />
              <span>{n.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <CoreStatusBadge />
          <div className="user-row">
            <div className="grow truncate small muted" title={email}>{email}</div>
            <button type="button" className="icon-btn" aria-label={theme === 'dark' ? '라이트 모드로 전환' : '다크 모드로 전환'} title="테마 전환" onClick={() => setPref(theme === 'dark' ? 'light' : 'dark')}>
              <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={16} />
            </button>
            <button type="button" className="icon-btn" aria-label="로그아웃" title="로그아웃" onClick={() => void signOut()}>
              <Icon name="logout" size={16} />
            </button>
          </div>
        </div>
      </aside>
      {!collapsed && (
        <ResizeHandle
          edge="right-of-left-column"
          label="사이드바 너비"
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
