import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate, useNavigate } from 'react-router';
import type { CatalogView } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { Badge, Button, EmptyState, IconButton, SearchInput } from '../../components/ui';
import { useCatalog, useCoreStatus } from '../../data/hooks';
import { useGuardedRun } from './SkillsSection';

type Found = CatalogView['found'];

/**
 * Narrows what was found on this computer to the rows matching every word of the query (case does not matter).
 * A skill matches on name, description and where it came from; an MCP server on name, kind, source and target.
 * The folder path of a skill is left out on purpose: every path shares the home folder, so it would match noise.
 */
export function filterFound(found: Found, query: string): Found {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return found;
  const hit = (...fields: (string | undefined)[]) => {
    const text = fields.filter(Boolean).join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  };
  return {
    skills: found.skills.filter((f) => hit(f.name, f.description, f.from)),
    mcp: found.mcp.filter((f) => hit(f.name, f.type, f.from, f.target)),
  };
}

/** Settings > Skills & MCP > "Found on this computer": the full list, with a search box, one level down. */
export function FoundScreen() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const core = useCoreStatus();
  const cat = useCatalog();
  const { busy, run } = useGuardedRun();
  const [query, setQuery] = useState('');

  const found = cat.view?.found;
  const shown = useMemo(() => (found ? filterFound(found, query) : null), [found, query]);
  const total = found ? found.skills.length + found.mcp.length : 0;

  // the catalog lives on the Core PC: other devices have nothing to list here
  if (!core.isThisDeviceCore) return <Navigate to="/settings" replace />;

  const back = () => navigate('/settings', { state: { section: 's-skills' } });

  return (
    <div className="page found-page">
      <header className="page-head">
        <div className="row">
          <IconButton icon="chevron-left" label={t('settings.skills.foundBack')} onClick={back} />
          <h1>{t('settings.skills.found')}</h1>
        </div>
      </header>
      {total > 0 && (
        <div className="toolbar">
          <div className="grow"><SearchInput value={query} onChange={setQuery} placeholder={t('settings.skills.foundSearch')} label={t('settings.skills.foundSearch')} /></div>
        </div>
      )}
      <div className="page-scroll">
        {!found || !shown ? (
          cat.error ? (
            <div className="stack">
              <p className="muted small" role="alert">{t('settings.skills.loadFailed')}: {cat.error}</p>
              <div className="row"><Button icon="refresh" onClick={() => void cat.reload()}>{t('common.retry')}</Button></div>
            </div>
          ) : (
            <p className="muted small">{cat.loading ? t('common.loading') : null}</p>
          )
        ) : total === 0 ? (
          <EmptyState icon="search" title={t('settings.skills.foundNone')} />
        ) : (
          <div className="stack-lg">
            <p className="muted small">{t('settings.skills.foundDesc')}</p>
            {cat.error && <p className="field-error" role="alert">{t('settings.skills.loadFailed')}: {cat.error}</p>}
            {shown.skills.length === 0 && shown.mcp.length === 0 && <p className="muted" role="status">{t('settings.skills.foundNoResults')}</p>}
            {shown.skills.length > 0 && (
              <div className="stack">
                <h2 className="found-group">{t('settings.skills.skills')} <span className="muted">{shown.skills.length}</span></h2>
                <ul className="cat-list">
                  {shown.skills.map((f) => (
                    <li key={f.name} className="cat-row">
                      <Icon name="sparkle" size={16} />
                      <strong>{f.name}</strong>
                      <Badge>{f.from}</Badge>
                      <span className="muted small grow truncate" title={f.path}>{f.description}</span>
                      <Button size="sm" disabled={busy !== null} aria-label={t('settings.skills.importLabel', { name: f.name })} onClick={() => void run(`skill:${f.name}`, () => cat.importFound('skill', f.name))}>{t('settings.skills.import')}</Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {shown.mcp.length > 0 && (
              <div className="stack">
                <h2 className="found-group">{t('settings.skills.mcp')} <span className="muted">{shown.mcp.length}</span></h2>
                <ul className="cat-list">
                  {shown.mcp.map((f) => (
                    <li key={f.name} className="cat-row">
                      <Icon name="link" size={16} />
                      <strong>{f.name}</strong>
                      <Badge>{f.type}</Badge>
                      {f.target ? <code className="muted small mono grow truncate" title={f.target}>{f.target}</code> : <span className="grow" />}
                      <Button size="sm" disabled={busy !== null} aria-label={t('settings.skills.importLabel', { name: f.name })} onClick={() => void run(`mcp:${f.name}`, () => cat.importFound('mcp', f.name))}>{t('settings.skills.import')}</Button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
