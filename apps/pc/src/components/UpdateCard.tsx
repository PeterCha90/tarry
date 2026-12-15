import { useTranslation } from 'react-i18next';
import { useNative } from '../data/provider';
import { useAppUpdate } from '../lib/appUpdate';
import { Icon } from './Icon';
import { Button } from './ui';

/** Where the installers are: the way out when the app cannot replace itself. */
export const DOWNLOAD_PAGE = 'https://tarry.here';

/**
 * Sits at the foot of the sidebar while a newer version is out. One click downloads, installs and restarts;
 * the × puts it away for that version (Settings keeps showing it).
 */
export function UpdateCard({ collapsed }: { collapsed: boolean }) {
  const { t } = useTranslation();
  const { state, updater } = useAppUpdate();
  const native = useNative();
  const update = state.available;
  const working = state.phase === 'downloading' || state.phase === 'installing';
  if (!update || (state.hidden === update.version && !working && state.phase !== 'failed')) return null;

  const percent = state.progress === null ? null : Math.round(state.progress * 100);
  const status =
    state.phase === 'installing' ? t('update.installing')
    : state.phase === 'downloading' ? (percent === null ? t('update.downloading') : t('update.downloadingPercent', { percent }))
    : state.phase === 'failed' ? t('update.failed')
    : t('update.restartHint');

  if (collapsed) {
    return (
      <button type="button" className="icon-btn update-dot" aria-label={t('update.available', { version: update.version })} title={t('update.available', { version: update.version })} disabled={working} onClick={() => void updater.install()}>
        <Icon name="download" size={16} />
      </button>
    );
  }
  return (
    <section className="update-card" aria-label={t('update.available', { version: update.version })} data-phase={state.phase}>
      <div className="update-card-head">
        <strong>{t('update.available', { version: update.version })}</strong>
        {!working && (
          <button type="button" className="icon-btn" aria-label={t('update.later')} title={t('update.later')} onClick={() => updater.hide()}>
            <Icon name="x" size={14} />
          </button>
        )}
      </div>
      <p className="muted small" role="status">{status}</p>
      {state.phase === 'failed' && (
        <>
          <p className="muted small">{t('update.failedHint')}</p>
          {state.error && <p className="muted small update-card-error">{state.error}</p>}
        </>
      )}
      {working ? (
        <span className="upload-bar" role="progressbar" aria-label={status} aria-valuemin={0} aria-valuemax={100} {...(percent === null ? {} : { 'aria-valuenow': percent })}>
          <span className="upload-bar-fill" style={{ width: `${state.phase === 'installing' ? 100 : (percent ?? 0)}%` }} />
        </span>
      ) : (
        <Button variant="primary" size="sm" className="update-card-go" onClick={() => void updater.install()}>
          {state.phase === 'failed' ? t('update.retry') : t('update.now')}
        </Button>
      )}
      {state.phase === 'failed' && (
        <Button variant="ghost" size="sm" className="update-card-go" onClick={() => void native.openExternal(DOWNLOAD_PAGE)}>
          {t('update.manual')}
        </Button>
      )}
    </section>
  );
}
