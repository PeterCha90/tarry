import { Navigate, Outlet } from 'react-router';
import { Spinner } from '../components/ui';
import { useCoreStatus } from '../data/hooks';

export function Loading() {
  return (
    <div className="center-fill">
      <Spinner size={24} />
    </div>
  );
}

/**
 * Chat and memory exist only while the account has AI on. `aiEnabled` is the only thing asked: it remembers the
 * last answer, so an app that starts offline keeps them although the Core cannot be read.
 */
export function RequireAi() {
  const { aiEnabled } = useCoreStatus();
  if (aiEnabled === null) return <Loading />;
  return aiEnabled ? <Outlet /> : <Navigate to="/todo" replace />;
}
