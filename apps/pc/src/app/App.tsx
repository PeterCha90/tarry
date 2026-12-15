import { useEffect } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router';
import { OPEN_SCREEN_EVENT } from '../data/live/events';
import { Spinner } from '../components/ui';
import { useAuth, useCoreStatus } from '../data/hooks';
import { useAppIconSync } from '../native/useAppIconSync';
import { useZoomShortcuts } from '../native/useZoomShortcuts';
import { AuthScreen } from '../screens/auth/AuthScreen';
import { BookmarkScreen } from '../screens/bookmark/BookmarkScreen';
import { CalendarScreen } from '../screens/calendar/CalendarScreen';
import { ChatScreen } from '../screens/chat/ChatScreen';
import { MemoryScreen } from '../screens/memory/MemoryScreen';
import { LinkDeviceScreen } from '../screens/onboarding/LinkDeviceScreen';
import { Onboarding } from '../screens/onboarding/Onboarding';
import { FoundScreen } from '../screens/settings/FoundScreen';
import { SettingsScreen } from '../screens/settings/SettingsScreen';
import { TodoScreen } from '../screens/todo/TodoScreen';
import { AppShell } from './AppShell';
import { TitlebarDrag } from './TitlebarDrag';
import { isOnboardingInProgress } from './onboardingFlag';

function Loading() {
  return (
    <div className="center-fill">
      <Spinner size={24} />
    </div>
  );
}

function RequireAuth() {
  const { state } = useAuth();
  const location = useLocation();
  if (state.status === 'loading') return <Loading />;
  // Remember where the user was heading so sign-in can send them back there.
  if (state.status === 'signedOut') return <Navigate to="/auth" replace state={{ from: location.pathname }} />;
  return <Outlet />;
}

/** PRD 4.2: registering this PC as the Core Device is mandatory before using the app. */
function RequireCore() {
  const core = useCoreStatus();
  if (core.loading) return <Loading />;
  if (!core.registered || isOnboardingInProgress()) return <Navigate to="/onboarding" replace />;
  // The account has a Core, but it is another PC and this one is not one of the account's devices yet: nothing
  // can be sent from here until it is linked (every write is signed as a device).
  if (!core.thisDeviceLinked) return <Navigate to="/link" replace />;
  return <Outlet />;
}

/** The link screen is only for a PC that is not registered while the account has a Core elsewhere. */
function RequireUnlinked() {
  const core = useCoreStatus();
  if (core.loading) return <Loading />;
  if (!core.registered || isOnboardingInProgress()) return <Navigate to="/onboarding" replace />;
  if (core.thisDeviceLinked) return <Navigate to="/" replace />;
  return <Outlet />;
}

function PublicOnly() {
  const { state } = useAuth();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;
  if (state.status === 'signedIn') return <Navigate to={from && from !== '/auth' ? from : '/'} replace />;
  return <Outlet />;
}

/** A2UI `open.screen` -> router. */
function useOpenScreen() {
  const navigate = useNavigate();
  useEffect(() => {
    const known = new Set(['chat', 'todo', 'bookmark', 'calendar', 'memory', 'settings']);
    const on = (e: Event) => {
      const screen = (e as CustomEvent<{ screen?: string }>).detail?.screen;
      if (screen && known.has(screen)) navigate(`/${screen}`);
    };
    window.addEventListener(OPEN_SCREEN_EVENT, on);
    return () => window.removeEventListener(OPEN_SCREEN_EVENT, on);
  }, [navigate]);
}

export function App() {
  useOpenScreen();
  useAppIconSync();
  useZoomShortcuts();
  return (
    <>
    <TitlebarDrag />
    <Routes>
      <Route element={<PublicOnly />}>
        <Route path="/auth" element={<AuthScreen />} />
      </Route>
      <Route element={<RequireAuth />}>
        <Route path="/onboarding" element={<Onboarding />} />
        <Route element={<RequireUnlinked />}>
          <Route path="/link" element={<LinkDeviceScreen />} />
        </Route>
        <Route element={<RequireCore />}>
          <Route element={<AppShell />}>
            <Route index element={<Navigate to="/chat" replace />} />
            <Route path="/chat/:conversationId?" element={<ChatScreen />} />
            <Route path="/todo" element={<TodoScreen />} />
            <Route path="/bookmark" element={<BookmarkScreen />} />
            <Route path="/calendar" element={<CalendarScreen />} />
            <Route path="/memory" element={<MemoryScreen />} />
            <Route path="/settings" element={<SettingsScreen />} />
            <Route path="/settings/found" element={<FoundScreen />} />
          </Route>
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </>
  );
}
