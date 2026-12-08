import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { McpServerSpec, McpType } from '@tarry/shared';
import { Icon } from '../../components/Icon';
import { Badge, Button, Field, IconButton, Input, Select, Switch, errMessage, useToast } from '../../components/ui';
import { useCatalog } from '../../data/hooks';

interface Pair {
  key: string;
  value: string;
}

function toRecord(rows: Pair[]): Record<string, string> | undefined {
  const entries = rows.filter((r) => r.key.trim()).map((r): [string, string] => [r.key.trim(), r.value]);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

export function SkillsSection() {
  const { t } = useTranslation();
  const cat = useCatalog();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  // One guard for every action so a double click cannot send the same command twice and errors always reach the person.
  async function run(key: string, fn: () => Promise<void>): Promise<boolean> {
    setBusy(key);
    try {
      await fn();
      return true;
    } catch (e) {
      toast.show(errMessage(e), 'danger');
      return false;
    } finally {
      setBusy(null);
    }
  }

  const view = cat.view;
  if (!view) {
    return cat.error ? (
      <div className="stack">
        <p className="muted small" role="alert">{t('settings.skills.loadFailed')}: {cat.error}</p>
        <div className="row"><Button icon="refresh" onClick={() => void cat.reload()}>{t('common.retry')}</Button></div>
      </div>
    ) : (
      <p className="muted small">{cat.loading ? t('common.loading') : null}</p>
    );
  }

  return (
    <div className="stack-lg">
      <p className="muted small">{t('settings.skills.warning')}</p>
      {cat.error && <p className="field-error" role="alert">{t('settings.skills.loadFailed')}: {cat.error}</p>}

      <div className="stack">
        <h3>{t('settings.skills.builtin')}</h3>
        <ul className="cat-list">
          {view.builtin.map((b) => (
            <li key={b.name} className="cat-row">
              <Icon name="wrench" size={16} />
              <strong>{b.name}</strong>
              <span className="muted small grow truncate" title={b.description}>{b.description}</span>
            </li>
          ))}
        </ul>
      </div>

      <div className="stack">
        <h3>{t('settings.skills.skills')}</h3>
        {view.skills.length === 0 ? (
          <p className="muted small">{t('settings.skills.skillsEmpty')}</p>
        ) : (
          <ul className="cat-list">
            {view.skills.map((s) => (
              <li key={s.name} className="cat-row">
                <Icon name="sparkle" size={16} />
                <strong>{s.name}</strong>
                {s.source === 'ego' && <Badge tone="info">{t('settings.skills.egoAuto')}</Badge>}
                {s.missing && <Badge tone="warning">{t('settings.skills.missing')}</Badge>}
                <span className="muted small grow truncate" title={s.description}>{s.description}</span>
                <Switch label={s.name} checked={s.enabled} disabled={busy !== null} onChange={(v) => void run(`skill:${s.name}`, () => cat.setEnabled('skill', s.name, v))} />
                {s.source !== 'ego' && (
                  <IconButton icon="trash" label={t('settings.skills.removeLabel', { name: s.name })} disabled={busy !== null} onClick={() => void run(`skill:${s.name}`, () => cat.removeSkill(s.name))} />
                )}
              </li>
            ))}
          </ul>
        )}
        <SkillAdd busy={busy !== null} onAdd={(src) => run('install', () => cat.installSkill(src))} />
      </div>

      <div className="stack">
        <h3>{t('settings.skills.mcp')}</h3>
        {view.mcp.length === 0 ? (
          <p className="muted small">{t('settings.skills.mcpEmpty')}</p>
        ) : (
          <ul className="cat-list">
            {view.mcp.map((m) => (
              <li key={m.name} className="cat-row">
                <Icon name="link" size={16} />
                <strong>{m.name}</strong>
                <Badge>{m.type}</Badge>
                {!m.codex && <Badge tone="warning">{t('settings.skills.codexMissing')}</Badge>}
                <code className="muted small mono grow truncate" title={m.target}>{m.target}</code>
                <Switch label={m.name} checked={m.enabled} disabled={busy !== null} onChange={(v) => void run(`mcp:${m.name}`, () => cat.setEnabled('mcp', m.name, v))} />
                <IconButton icon="trash" label={t('settings.skills.removeLabel', { name: m.name })} disabled={busy !== null} onClick={() => void run(`mcp:${m.name}`, () => cat.removeMcp(m.name))} />
              </li>
            ))}
          </ul>
        )}
        <McpAdd busy={busy !== null} onAdd={(name, server) => run('mcp-add', () => cat.addMcp(name, server))} />
      </div>

      {(view.found.skills.length > 0 || view.found.mcp.length > 0) && (
        <div className="stack">
          <h3>{t('settings.skills.found')}</h3>
          <ul className="cat-list">
            {view.found.skills.map((f) => (
              <li key={`skill:${f.name}`} className="cat-row">
                <Icon name="sparkle" size={16} />
                <strong>{f.name}</strong>
                <span className="muted small grow truncate" title={f.path}>{f.description}</span>
                <Button size="sm" disabled={busy !== null} aria-label={t('settings.skills.importLabel', { name: f.name })} onClick={() => void run(`found:${f.name}`, () => cat.importFound('skill', f.name))}>{t('settings.skills.import')}</Button>
              </li>
            ))}
            {view.found.mcp.map((f) => (
              <li key={`mcp:${f.name}`} className="cat-row">
                <Icon name="link" size={16} />
                <strong>{f.name}</strong>
                <Badge>{f.type}</Badge>
                <span className="grow" />
                <Button size="sm" disabled={busy !== null} aria-label={t('settings.skills.importLabel', { name: f.name })} onClick={() => void run(`found:${f.name}`, () => cat.importFound('mcp', f.name))}>{t('settings.skills.import')}</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function SkillAdd({ busy, onAdd }: { busy: boolean; onAdd: (source: string) => Promise<boolean> }) {
  const { t } = useTranslation();
  const [source, setSource] = useState('');
  async function submit() {
    if (!source.trim() || busy) return;
    if (await onAdd(source.trim())) setSource('');
  }
  return (
    <div className="row">
      <Input
        aria-label={t('settings.skills.source')}
        className="mono"
        placeholder="/Users/me/skills/pdf  ·  https://github.com/…"
        value={source}
        onChange={(e) => setSource(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void submit(); }}
      />
      <Button icon="plus" disabled={!source.trim() || busy} onClick={() => void submit()}>{t('settings.skills.add')}</Button>
    </div>
  );
}

function McpAdd({ busy, onAdd }: { busy: boolean; onAdd: (name: string, server: McpServerSpec) => Promise<boolean> }) {
  const { t } = useTranslation();
  const [name, setName] = useState('');
  const [type, setType] = useState<McpType>('http');
  const [url, setUrl] = useState('');
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');
  const [rows, setRows] = useState<Pair[]>([]);
  const stdio = type === 'stdio';
  const ready = name.trim() !== '' && (stdio ? command.trim() !== '' : url.trim() !== '');

  const setRow = (i: number, patch: Partial<Pair>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  const [rowError, setRowError] = useState<string | null>(null);

  async function submit() {
    if (!ready || busy) return;
    if (rows.some((r) => !r.key.trim() && r.value)) {
      setRowError(t(stdio ? 'settings.skills.envNameRequired' : 'settings.skills.headerNameRequired'));
      return;
    }
    setRowError(null);
    const extra = toRecord(rows);
    const server: McpServerSpec = stdio
      ? { type: 'stdio', command: command.trim(), ...(args.trim() ? { args: args.trim().split(/\s+/) } : {}), ...(extra ? { env: extra } : {}) }
      : { type, url: url.trim(), ...(extra ? { headers: extra } : {}) };
    if (await onAdd(name.trim(), server)) {
      setName('');
      setUrl('');
      setCommand('');
      setArgs('');
      setRows([]);
    }
  }

  return (
    <div className="stack">
      <div className="row">
        <Input aria-label={t('settings.skills.mcpName')} placeholder="ha" value={name} onChange={(e) => setName(e.target.value)} />
        <Select aria-label={t('settings.skills.mcpType')} className="select-w" value={type} onChange={(e) => { setType(e.target.value as McpType); setRows([]); }}>
          <option value="http">http</option>
          <option value="sse">sse</option>
          <option value="stdio">stdio</option>
        </Select>
      </div>
      {stdio ? (
        <div className="row">
          <Input aria-label={t('settings.skills.command')} className="mono" placeholder="npx" value={command} onChange={(e) => setCommand(e.target.value)} />
          <Field label={t('settings.skills.args')} hint={t('settings.skills.argsHint')} htmlFor="mcp-args">
            <Input id="mcp-args" className="mono" placeholder="-y @acme/server" value={args} onChange={(e) => setArgs(e.target.value)} />
          </Field>
        </div>
      ) : (
        <Input aria-label={t('settings.skills.mcpUrl')} className="mono" placeholder="https://…/mcp" value={url} onChange={(e) => setUrl(e.target.value)} />
      )}
      {rows.map((r, i) => (
        <div key={i} className="row">
          <Input aria-label={t(stdio ? 'settings.skills.envName' : 'settings.skills.headerName', { n: i + 1 })} className="mono" value={r.key} onChange={(e) => setRow(i, { key: e.target.value })} />
          <Input type="password" autoComplete="off" aria-label={t(stdio ? 'settings.skills.envValue' : 'settings.skills.headerValue', { n: i + 1 })} className="mono" value={r.value} onChange={(e) => setRow(i, { value: e.target.value })} />
          <IconButton icon="trash" label={t(stdio ? 'settings.skills.removeEnv' : 'settings.skills.removeHeader', { n: i + 1 })} onClick={() => setRows((x) => x.filter((_, j) => j !== i))} />
        </div>
      ))}
      {rowError && <p className="field-error" role="alert">{rowError}</p>}
      <div className="row">
        <Button icon="plus" variant="ghost" onClick={() => setRows((r) => [...r, { key: '', value: '' }])}>{t(stdio ? 'settings.skills.addEnv' : 'settings.skills.addHeader')}</Button>
        <Button icon="plus" disabled={!ready || busy} onClick={() => void submit()}>{t('settings.skills.addMcp')}</Button>
      </div>
    </div>
  );
}
