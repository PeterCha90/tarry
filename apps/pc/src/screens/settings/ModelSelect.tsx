import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Engine, ModelCatalogData, ModelEntry, ModelSlot } from '@tarry/shared';
import { Input, Select } from '../../components/ui';
import { useModels } from '../../data/hooks';
import { t as tr } from '../../i18n';

const CLAUDE_ALIASES = ['opus', 'sonnet', 'haiku'] as const;

/** The engine's own list, or a fixed one while it has none (Codex: none, so the user types the name). */
export function modelChoices(engine: Engine, catalog: ModelCatalogData): ModelEntry[] {
  const listed = catalog[engine]?.models ?? [];
  if (listed.length > 0) return listed;
  if (engine === 'claude-code') return CLAUDE_ALIASES.map((id) => ({ id, name: tr(`settings.engine.models.${id}`) }));
  return [];
}

/** False only when there is a list and the model is neither in it nor a Claude alias; no list means nothing to warn about. */
export function isListed(engine: Engine, model: string, catalog: ModelCatalogData): boolean {
  const listed = catalog[engine]?.models ?? [];
  if (listed.length === 0) return true;
  if (engine === 'claude-code' && (CLAUDE_ALIASES as readonly string[]).includes(model)) return true;
  return listed.some((m) => m.id === model || m.resolved === model);
}

export function ModelSelect({ engine, slot, value, onChange }: { engine: Engine; slot: ModelSlot; value: string | undefined; onChange(v: string | null): void }) {
  const { t } = useTranslation();
  const { catalog, unavailable } = useModels();
  const choices = modelChoices(engine, catalog);
  const label = t(`settings.engine.slots.${slot}`);
  const [pickedCustom, setPickedCustom] = useState(false);
  const [draft, setDraft] = useState(value ?? '');
  // Saved settings can arrive after the first render
  useEffect(() => setDraft(value ?? ''), [value]);
  const custom = pickedCustom || (!!value && !choices.some((m) => m.id === value));
  const commit = () => {
    if (draft.trim() !== (value ?? '')) onChange(draft.trim() || null);
  };
  const gone = !!value && unavailable.some((n) => n.engine === engine && n.slot === slot && n.model === value);
  const notListed = !!value && !isListed(engine, value, catalog);
  return (
    <div className="setting-row">
      <div className="grow">
        <strong>{label}</strong>
        <p className="muted small">{t(`settings.engine.slotHint.${slot}`)}</p>
        {notListed && <p className="muted small">{t('settings.engine.notListed')}</p>}
        {gone && <p className="field-error" role="alert">{t('settings.engine.unavailable', { model: value })}</p>}
      </div>
      <div className="row">
        {choices.length > 0 && (
          <Select
            aria-label={label}
            className="select-w"
            value={custom ? 'custom' : (value ?? '')}
            onChange={(e) => {
              const v = e.target.value;
              setPickedCustom(v === 'custom');
              if (v === 'custom') return;
              setDraft(v);
              onChange(v || null);
            }}
          >
            <option value="">{t('settings.engine.default')}</option>
            {choices.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            <option value="custom">{t('settings.engine.custom')}</option>
          </Select>
        )}
        {(choices.length === 0 || custom) && (
          <Input
            aria-label={`${label} ${t('settings.engine.modelName')}`}
            className="select-w"
            value={draft}
            placeholder={t(`settings.engine.modelPlaceholder.${engine}`)}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        )}
      </div>
    </div>
  );
}
