import { useContext, useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import type { Action, ComponentOf } from '@tarry/a2ui';
import { FormContext, useBinding, useEnv, useFireAction, useSurface } from '../env.js';
import { formatBytes } from '../format.js';
import { Icon } from '../icons.js';
import { Children, Node } from '../node.js';
import { UiButton, UiSwitch } from '../ui.js';
import { useI18n } from '../i18n.js';

// ---------------------------------------------------------------- buttons

export function Button({ c }: { c: ComponentOf<'Button'> }) {
  const fire = useFireAction(c.id);
  const form = useContext(FormContext);
  const isSubmit = form?.submitId === c.id;
  return (
    <UiButton
      label={c.label}
      variant={c.variant ?? 'secondary'}
      type={isSubmit ? 'submit' : 'button'}
      // The surrounding <form> fires the action on submit so native validation runs first.
      {...(isSubmit ? {} : { onClick: () => fire(c.action) })}
    />
  );
}

export function ButtonGroup({ c }: { c: ComponentOf<'ButtonGroup'> }) {
  return (
    <div className="a2-row a2-gap-sm a2-wrap" role="group">
      <Children ids={c.children} />
    </div>
  );
}

export function IconButton({ c }: { c: ComponentOf<'IconButton'> }) {
  const fire = useFireAction(c.id);
  return <UiButton isIconOnly label={c.label} variant="ghost" icon={<Icon name={c.icon} />} onClick={() => fire(c.action)} />;
}

// ---------------------------------------------------------------- field plumbing

function Field({ id, label, required, children }: { id: string; label: string; required?: boolean | undefined; children: ReactNode }) {
  const { tx } = useI18n();
  return (
    <div className="a2-field">
      <label htmlFor={id} className="a2-label">
        {label}
        {required && <span className="a2-required">{tx.required}</span>}
      </label>
      {children}
    </div>
  );
}

function Fieldset({ label, children }: { label?: string | undefined; children: ReactNode }) {
  return (
    <fieldset className="a2-fieldset">
      {label && <legend className="a2-label">{label}</legend>}
      {children}
    </fieldset>
  );
}

/** Text typed by the user is held locally and mirrored into the data model, so partial input ("1.") survives. */
function useDraft(modelValue: string, commit: (v: string) => void): [string, (v: string) => void] {
  const [draft, setDraft] = useState(modelValue);
  useEffect(() => {
    setDraft((d) => (d === modelValue ? d : modelValue));
  }, [modelValue]);
  return [
    draft,
    (v) => {
      setDraft(v);
      commit(v);
    },
  ];
}

// ---------------------------------------------------------------- text

export function TextInput({ c }: { c: ComponentOf<'TextInput'> }) {
  const id = useId();
  const [value, set] = useBinding<string>(c.bind);
  return (
    <Field id={id} label={c.label} required={c.required}>
      <input
        id={id}
        className="a2-input"
        type="text"
        value={value ?? ''}
        placeholder={c.placeholder}
        required={c.required}
        onChange={(e) => set(e.target.value)}
      />
    </Field>
  );
}

export function TextArea({ c }: { c: ComponentOf<'TextArea'> }) {
  const id = useId();
  const [value, set] = useBinding<string>(c.bind);
  return (
    <Field id={id} label={c.label}>
      <textarea id={id} className="a2-input a2-textarea" rows={c.rows ?? 3} value={value ?? ''} onChange={(e) => set(e.target.value)} />
    </Field>
  );
}

export function NumberInput({ c }: { c: ComponentOf<'NumberInput'> }) {
  const id = useId();
  const [value, set] = useBinding<number>(c.bind);
  const [draft, setDraft] = useDraft(value === undefined ? '' : String(value), (text) => {
    const n = text.trim() === '' ? undefined : Number(text);
    set(n === undefined || Number.isNaN(n) ? undefined : n);
  });
  return (
    <Field id={id} label={c.label}>
      <input
        id={id}
        className="a2-input"
        type="number"
        inputMode="decimal"
        value={draft}
        min={c.min}
        max={c.max}
        step={c.step ?? 'any'}
        onChange={(e) => setDraft(e.target.value)}
      />
    </Field>
  );
}

// ---------------------------------------------------------------- choice

type Option = { label: string; value: string };

export function Checkbox({ c }: { c: ComponentOf<'Checkbox'> }) {
  const id = useId();
  const [value, set] = useBinding<boolean>(c.bind);
  return (
    <label htmlFor={id} className="a2-check">
      <input id={id} type="checkbox" checked={value === true} onChange={(e) => set(e.target.checked)} />
      <span>{c.label}</span>
    </label>
  );
}

function asStrings(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

function CheckGroup({ options, bind, label }: { options: Option[]; bind: string; label?: string | undefined }) {
  const [value, set] = useBinding<string[]>(bind);
  const selected = asStrings(value);
  const toggle = (v: string, on: boolean) => set(on ? [...selected.filter((x) => x !== v), v] : selected.filter((x) => x !== v));
  return (
    <Fieldset label={label}>
      <div className="a2-col a2-gap-sm">
        {options.map((o) => (
          <label key={o.value} className="a2-check">
            <input type="checkbox" checked={selected.includes(o.value)} onChange={(e) => toggle(o.value, e.target.checked)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </Fieldset>
  );
}

export function CheckboxList({ c }: { c: ComponentOf<'CheckboxList'> }) {
  return <CheckGroup options={c.options} bind={c.bind} />;
}

export function MultiSelect({ c }: { c: ComponentOf<'MultiSelect'> }) {
  const [value, set] = useBinding<string[]>(c.bind);
  const selected = asStrings(value);
  return (
    <Fieldset label={c.label}>
      <div className="a2-row a2-gap-sm a2-wrap">
        {c.options.map((o) => {
          const on = selected.includes(o.value);
          return (
            <label key={o.value} className={`a2-pill${on ? ' a2-pill-on' : ''}`}>
              <input
                type="checkbox"
                className="a2-sr-only"
                checked={on}
                onChange={(e) => set(e.target.checked ? [...selected, o.value] : selected.filter((x) => x !== o.value))}
              />
              {o.label}
            </label>
          );
        })}
      </div>
    </Fieldset>
  );
}

export function Switch({ c }: { c: ComponentOf<'Switch'> }) {
  const [value, set] = useBinding<boolean>(c.bind);
  return <UiSwitch label={c.label} value={value === true} onChange={set} />;
}

export function RadioList({ c }: { c: ComponentOf<'RadioList'> }) {
  const name = useId();
  const [value, set] = useBinding<string>(c.bind);
  return (
    <Fieldset>
      <div className="a2-col a2-gap-sm" role="radiogroup">
        {c.options.map((o) => (
          <label key={o.value} className="a2-check">
            <input type="radio" name={name} checked={value === o.value} onChange={() => set(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </Fieldset>
  );
}

export function SegmentedControl({ c }: { c: ComponentOf<'SegmentedControl'> }) {
  const { tx } = useI18n();
  const name = useId();
  const [value, set] = useBinding<string>(c.bind);
  return (
    <div className="a2-segmented" role="radiogroup" aria-label={tx.select}>
      {c.options.map((o) => (
        <label key={o.value} className={`a2-segment${value === o.value ? ' a2-segment-on' : ''}`}>
          <input type="radio" className="a2-sr-only" name={name} checked={value === o.value} onChange={() => set(o.value)} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

export function Select({ c }: { c: ComponentOf<'Select'> }) {
  const { tx } = useI18n();
  const id = useId();
  const [value, set] = useBinding<string>(c.bind);
  return (
    <Field id={id} label={c.label}>
      <select id={id} className="a2-input" value={value ?? ''} onChange={(e) => set(e.target.value)}>
        <option value="" disabled>
          {tx.selectPlaceholder}
        </option>
        {c.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function Slider({ c }: { c: ComponentOf<'Slider'> }) {
  const id = useId();
  const [value, set] = useBinding<number>(c.bind);
  const shown = typeof value === 'number' ? value : c.min;
  return (
    <Field id={id} label={c.label}>
      <div className="a2-row a2-gap-md a2-align-center">
        <input
          id={id}
          className="a2-range"
          type="range"
          min={c.min}
          max={c.max}
          step={c.step ?? 1}
          value={shown}
          onChange={(e) => set(Number(e.target.value))}
        />
        <output htmlFor={id} className="a2-mono">
          {shown}
        </output>
      </div>
    </Field>
  );
}

// ---------------------------------------------------------------- date & time

/** ISO instant -> `YYYY-MM-DDTHH:mm` in local time (what <input type=datetime-local> wants). */
export function isoToLocalInput(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** Local `YYYY-MM-DDTHH:mm` -> ISO instant (UTC). Empty or invalid -> undefined. */
export function localInputToIso(v: string): string | undefined {
  if (!v) return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

function SimpleInput({ type, label, bind }: { type: 'date' | 'time'; label: string; bind: string }) {
  const id = useId();
  const [value, set] = useBinding<string>(bind);
  return (
    <Field id={id} label={label}>
      <input id={id} className="a2-input" type={type} value={value ?? ''} onChange={(e) => set(e.target.value || undefined)} />
    </Field>
  );
}

export function DateInput({ c }: { c: ComponentOf<'DateInput'> }) {
  return <SimpleInput type="date" label={c.label} bind={c.bind} />;
}

export function TimeInput({ c }: { c: ComponentOf<'TimeInput'> }) {
  return <SimpleInput type="time" label={c.label} bind={c.bind} />;
}

/** Stored as an ISO 8601 instant (UTC); shown and edited in the viewer's local time. */
export function DateTimeInput({ c }: { c: ComponentOf<'DateTimeInput'> }) {
  const id = useId();
  const [value, set] = useBinding<string>(c.bind);
  return (
    <Field id={id} label={c.label}>
      <input
        id={id}
        className="a2-input"
        type="datetime-local"
        value={isoToLocalInput(value)}
        onChange={(e) => set(localInputToIso(e.target.value))}
      />
    </Field>
  );
}

/** Stored as `{ start: 'YYYY-MM-DD', end: 'YYYY-MM-DD' }`. */
export function DateRangeInput({ c }: { c: ComponentOf<'DateRangeInput'> }) {
  const { tx } = useI18n();
  const startId = useId();
  const endId = useId();
  const [value, set] = useBinding<{ start?: string; end?: string }>(c.bind);
  const start = value?.start ?? '';
  const end = value?.end ?? '';
  const update = (next: { start?: string; end?: string }) => {
    const out: { start?: string; end?: string } = {};
    if (next.start) out.start = next.start;
    if (next.end) out.end = next.end;
    set(out.start || out.end ? out : undefined);
  };
  return (
    <Fieldset label={c.label}>
      <div className="a2-row a2-gap-sm a2-align-center a2-wrap">
        <div className="a2-field">
          <label htmlFor={startId} className="a2-caption a2-muted">
            {tx.start}
          </label>
          <input id={startId} className="a2-input" type="date" value={start} max={end || undefined} onChange={(e) => update({ start: e.target.value, end })} />
        </div>
        <span aria-hidden="true">~</span>
        <div className="a2-field">
          <label htmlFor={endId} className="a2-caption a2-muted">
            {tx.end}
          </label>
          <input id={endId} className="a2-input" type="date" value={end} min={start || undefined} onChange={(e) => update({ start, end: e.target.value })} />
        </div>
      </div>
    </Fieldset>
  );
}

// ---------------------------------------------------------------- file & form

/**
 * The data model only receives metadata (`[{ name, size, type }]`). The `File` objects go to
 * `onFiles` so the app can hand them to the file relay.
 */
export function FileInput({ c }: { c: ComponentOf<'FileInput'> }) {
  const id = useId();
  const env = useEnv();
  const [value, set] = useBinding<Array<{ name: string; size: number; type: string }>>(c.bind);
  const onChange = (files: FileList | null) => {
    const list = files ? Array.from(files) : [];
    set(list.length ? list.map((f) => ({ name: f.name, size: f.size, type: f.type })) : undefined);
    env.onFiles?.(env.surfaceId, c.bind, list);
  };
  return (
    <Field id={id} label={c.label}>
      <input id={id} className="a2-input a2-file" type="file" multiple accept={c.accept} onChange={(e) => onChange(e.target.files)} />
      {value && value.length > 0 && (
        <ul className="a2-file-list">
          {value.map((f, i) => (
            <li key={i} className="a2-caption a2-muted">
              {f.name} ({formatBytes(f.size)})
            </li>
          ))}
        </ul>
      )}
    </Field>
  );
}

export function Form({ c }: { c: ComponentOf<'Form'> }) {
  const surface = useSurface();
  const fire = useFireAction(c.submit);
  const submit = surface.components[c.submit] as { component?: string; action?: Action } | undefined;
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (submit?.component === 'Button' && submit.action) fire(submit.action);
  };
  return (
    <FormContext.Provider value={{ submitId: c.submit }}>
      <form className="a2-col a2-gap-md" onSubmit={onSubmit}>
        <Children ids={c.children.filter((id) => id !== c.submit)} />
        <div>
          <Node id={c.submit} />
        </div>
      </form>
    </FormContext.Provider>
  );
}
