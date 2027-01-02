import { useTranslation } from 'react-i18next';
import { NOTICES } from '@tarry/pet/notices';

/** The open source that ships inside the app, and what in it is not open. */
export function NoticesSection() {
  const { t } = useTranslation();
  return (
    <div className="stack">
      {NOTICES.map((notice) => (
        <details key={notice.name} className="notice">
          <summary>{`${notice.name} ${notice.version} (${notice.licence})`}</summary>
          <pre className="notice-text" tabIndex={0}>{notice.text}</pre>
        </details>
      ))}
      <p className="muted small">{t('settings.notices.dog')}</p>
    </div>
  );
}
