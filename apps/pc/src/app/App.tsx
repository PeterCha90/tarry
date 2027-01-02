import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router';
import { OPEN_SCREEN_EVENT } from '../data/live/events';
import { useAuth, useCoreStatus, useDevices } from '../data/hooks';
import { useAppIconSync } from '../native/useAppIconSync';
import { PetDesktop } from '../pet/PetDesktop';
import { usePetFloor } from '../pet/petFloor';
import { useZoomShortcuts } from '../native/useZoomShortcuts';
import { AuthScreen } from '../screens/auth/AuthScreen';
import { BookmarkScreen } from '../screens/bookmark/BookmarkScreen';
import { CalendarScreen } from '../screens/calendar/CalendarScreen';
import { ChatScreen } from '../screens/chat/ChatScreen';
import { MemoryScreen } from '../screens/memory/MemoryScreen';
import { Onboarding } from '../screens/onboarding/Onboarding';
import { FoundScreen } from '../screens/settings/FoundScreen';
import { SettingsScreen } from '../screens/settings/SettingsScreen';
import { StorageScreen } from '../screens/storage/StorageScreen';
import { TodoScreen } from '../screens/todo/TodoScreen';
import { Boundary, LoadFailed } from '../screens/pet/Boundary';
import { AppShell } from './AppShell';
import { Loading, RequireAi } from './RequireAi';
import { TitlebarDrag } from './TitlebarDrag';
import { isOnboardingInProgress } from './onboardingFlag';

// the 3D code is read only when the puppy's home is opened
const PetHomeScreen = lazy(() => import('../screens/pet/PetHomeScreen'));

function RequireAuth() {
  const { state } = useAuth();
  const location = useLocation();
  if (state.status === 'loading') return <Loading />;
  // Remember where the user was heading so sign-in can send them back there.
  if (state.status === 'signedOut') return <Navigate to="/auth" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
}

/** The part of Tarry's window the dog on the desktop walks over is left free. */
function PetFloor() {
  usePetFloor();
  return null;
}

/** A PC that was just added to the account goes through the first-run steps. Nothing else gates the app. */
function RequireOnboarded() {
  const { thisDeviceId, registration } = useDevices();
  // a new PC gets its onboarding flag only when registration answers: deciding earlier would flash the app first
  if (!thisDeviceId && registration === 'pending') return <Loading />;
  if (isOnboardingInProgress()) return <Navigate to="/onboarding" replace />;
  // the dog waits for the first-run steps: opening its home in the middle of them would start them over
  return (
    <>
      <PetDesktop />
      <PetFloor />
      <Outlet />
    </>
  );
}

function Home() {
  const { aiEnabled } = useCoreStatus();
  if (aiEnabled === null) return <Loading />;
  return <Navigate to={aiEnabled ? '/chat' : '/todo'} replace />;
}

function PublicOnly() {
  const { state } = useAuth();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;
  if (state.status === 'signedIn') return <Navigate to={from && from !== '/auth' ? from : '/'} replace />;
  return <Outlet />;
}

/** The notepad is a tab of the storage screen; old links keep their query and state. */
function NotepadRedirect() {
  const { search, hash, state } = useLocation();
  const params = new URLSearchParams(search);
  params.delete('tab');
  const rest = params.toString();
  return <Navigate to={{ pathname: '/storage', search: rest ? `?tab=notepad&${rest}` : '?tab=notepad', hash }} state={state} replace />;
}

/** A2UI `open.screen` -> router. */
function useOpenScreen() {
  const navigate = useNavigate();
  useEffect(() => {
    const known = new Set(['chat', 'todo', 'bookmark', 'calendar', 'memory', 'settings', 'notepad', 'storage', 'pet']);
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
        <Route element={<RequireOnboarded />}>
          <Route element={<AppShell />}>
            <Route index element={<Home />} />
            {/* `/pet` is what opens the home. It is not where it stays: pet.html is the dog's own page, and a reload
                at `/pet` would put that into Tarry's window */}
            <Route path="/pet" element={<Navigate to="/puppy" replace />} />
            <Route path="/puppy" element={<Boundary fallback={<LoadFailed />}><Suspense fallback={<Loading />}><PetHomeScreen /></Suspense></Boundary>} />
            <Route element={<RequireAi />}>
              <Route path="/chat/:conversationId?" element={<ChatScreen />} />
              <Route path="/memory" element={<MemoryScreen />} />
            </Route>
            <Route path="/todo" element={<TodoScreen />} />
            <Route path="/calendar" element={<CalendarScreen />} />
            <Route path="/notepad" element={<NotepadRedirect />} />
            <Route path="/storage" element={<StorageScreen />} />
            <Route path="/bookmark" element={<BookmarkScreen />} />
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
