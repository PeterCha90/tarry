import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  PanResponder,
  ScrollView,
  Switch as RNSwitch,
  Text,
  TextInput as RNTextInput,
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { childRefs, resolvePointer } from '@tarry/a2ui';
import { radius, spacing } from '@tarry/shared/tokens';
import { ComponentsContext, DataModelContext, useAction, useBind, useRenderer } from '../context.js';
import {
  formatDateKo,
  parseDateLike,
  parseIsoDate,
  pad2,
  toIsoDate,
  toLocalIso,
} from '../format.js';
import { RenderChildren } from '../node.js';
import { textStyle, themedStyles, toneColors, sans } from '../theme.js';
import type { NodeProps, PickedFile } from '../types.js';
import { IconGlyph, Sheet, Touch, labelStyle } from '../ui.js';
import { DatePickerSheet } from './DatePickerSheet.js';
import { useI18n } from '../i18n.js';

const useStyles = themedStyles((t) => ({
  field: { gap: spacing.xs },
  label: labelStyle(t),
  required: { color: t.tones.danger.solid },
  input: {
    ...textStyle(t, 'body'),
    minHeight: 44,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: t.colors.borderStrong,
    backgroundColor: t.colors.surface,
  },
  inputError: { borderColor: t.tones.danger.solid },
  error: textStyle(t, 'caption', { color: t.tones.danger.fg }),
  button: {
    minHeight: 44,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
    borderWidth: 1,
  },
  buttonText: textStyle(t, 'body', { fontFamily: sans.semibold }),
  buttonGroup: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: t.colors.surfaceSunken,
  },
  segWrap: { flexDirection: 'row', backgroundColor: t.colors.surfaceSunken, borderRadius: radius.md, padding: 3 },
  seg: { flex: 1, minHeight: 38, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm },
  segActive: { backgroundColor: t.colors.surfaceRaised, borderWidth: 1, borderColor: t.colors.border },
  segText: textStyle(t, 'label', { color: t.colors.textMuted, fontFamily: sans.medium }),
  segTextActive: { color: t.colors.text, fontFamily: sans.semibold },
  optionRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 44, paddingVertical: spacing.xs },
  box: { width: 22, height: 22, borderWidth: 2, borderColor: t.colors.borderStrong, alignItems: 'center', justifyContent: 'center' },
  optionText: textStyle(t, 'body', { flex: 1 }),
  sliderTrack: { height: 6, borderRadius: 3, backgroundColor: t.colors.surfaceSunken },
  sliderFill: { height: 6, borderRadius: 3, backgroundColor: t.colors.primary },
  sliderThumb: {
    position: 'absolute',
    top: 11,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: t.colors.surfaceRaised,
    borderWidth: 2,
    borderColor: t.colors.primary,
  },
  selectText: textStyle(t, 'body', { flex: 1 }),
  placeholder: { color: t.colors.textMuted },
  stepBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: t.colors.borderStrong,
    backgroundColor: t.colors.surface,
  },
  formError: { padding: spacing.sm, borderRadius: radius.sm, backgroundColor: t.tones.danger.bg },
}));

// ---------------------------------------------------------------------------
// Form (required-field validation for the submit button)
// ---------------------------------------------------------------------------

interface FormValue {
  submitId: string;
  /** Marks the form as submitted and returns whether every required field is filled. */
  validate(): boolean;
  /** Bind paths of required fields that are empty after a failed submit. */
  invalid: ReadonlySet<string>;
}
const FormContext = createContext<FormValue | null>(null);

function isEmpty(v: unknown): boolean {
  return v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
}

export const Form = memo(function Form({ c, depth }: NodeProps<'Form'>) {
  const { tx } = useI18n();
  const { s } = useStyles();
  const components = useContext(ComponentsContext);
  const dm = useContext(DataModelContext);
  const [submitted, setSubmitted] = useState(false);

  const required = useMemo(() => {
    const out: { bind: string; label: string }[] = [];
    const seen = new Set<string>();
    const walk = (id: string) => {
      if (seen.has(id)) return;
      seen.add(id);
      const comp = components[id];
      if (!comp) return;
      if (comp.component === 'TextInput' && comp.required) out.push({ bind: comp.bind, label: comp.label });
      for (const ref of childRefs(comp)) walk(ref);
    };
    c.children.forEach(walk);
    return out;
  }, [components, c.children]);

  const missing = required.filter((r) => isEmpty(resolvePointer(dm, r.bind)));
  const dmRef = useRef(dm);
  dmRef.current = dm;
  const requiredRef = useRef(required);
  requiredRef.current = required;

  const validate = useCallback(() => {
    setSubmitted(true);
    return requiredRef.current.every((r) => !isEmpty(resolvePointer(dmRef.current, r.bind)));
  }, []);

  const invalid = useMemo(
    () => (submitted ? new Set(missing.map((m) => m.bind)) : new Set<string>()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [submitted, missing.map((m) => m.bind).join('|')],
  );
  const value = useMemo<FormValue>(() => ({ submitId: c.submit, validate, invalid }), [c.submit, validate, invalid]);

  return (
    <FormContext.Provider value={value}>
      <View style={{ gap: spacing.md }}>
        <RenderChildren ids={c.children} depth={depth} />
        {invalid.size > 0 ? (
          <View style={s.formError} accessibilityRole="alert" accessibilityLiveRegion="polite">
            <Text style={s.error}>{tx.missingFields(missing.map((m) => m.label).join(', '))}</Text>
          </View>
        ) : null}
        <RenderChildren ids={[c.submit]} depth={depth} />
      </View>
    </FormContext.Provider>
  );
});

// ---------------------------------------------------------------------------
// Buttons
// ---------------------------------------------------------------------------

function usePending(): [boolean, (run: () => void | Promise<void>) => void] {
  const [pending, setPending] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const run = useCallback((fn: () => void | Promise<void>) => {
    let result: void | Promise<void>;
    try {
      result = fn();
    } catch (e) {
      console.warn('[a2ui-native] action handler threw', e);
      return;
    }
    if (result && typeof (result as Promise<void>).then === 'function') {
      setPending(true);
      (result as Promise<void>)
        .catch((e: unknown) => console.warn('[a2ui-native] action handler rejected', e))
        .finally(() => {
          if (mounted.current) setPending(false);
        });
    }
  }, []);
  return [pending, run];
}

export const Button = memo(function Button({ c }: NodeProps<'Button'>) {
  const { t, s } = useStyles();
  const run = useAction(c.id);
  const form = useContext(FormContext);
  const [pending, exec] = usePending();
  const variant = c.variant ?? 'secondary';
  const palette =
    variant === 'primary'
      ? { bg: t.colors.primary, fg: t.colors.primaryText, border: t.colors.primary }
      : variant === 'danger'
        ? { bg: t.tones.danger.solid, fg: '#FFFFFF', border: t.tones.danger.solid }
        : variant === 'ghost'
          ? { bg: 'transparent', fg: t.colors.primary, border: 'transparent' }
          : { bg: t.colors.surface, fg: t.colors.text, border: t.colors.borderStrong };
  const onPress = () => {
    if (form && form.submitId === c.id && !form.validate()) return;
    exec(() => run(c.action));
  };
  return (
    <Touch
      onPress={onPress}
      disabled={pending}
      label={c.label}
      style={[s.button, { backgroundColor: palette.bg, borderColor: palette.border }]}
    >
      <Text style={[s.buttonText, { color: palette.fg }]}>{c.label}</Text>
    </Touch>
  );
});

export const ButtonGroup = memo(function ButtonGroup({ c, depth }: NodeProps<'ButtonGroup'>) {
  const { s } = useStyles();
  return (
    <View style={s.buttonGroup}>
      <RenderChildren ids={c.children} depth={depth} />
    </View>
  );
});

export const IconButton = memo(function IconButton({ c }: NodeProps<'IconButton'>) {
  const { t, s } = useStyles();
  const run = useAction(c.id);
  const [pending, exec] = usePending();
  return (
    <Touch onPress={() => exec(() => run(c.action))} disabled={pending} label={c.label} style={s.iconButton}>
      <IconGlyph name={c.icon} size={20} color={t.colors.text} />
    </Touch>
  );
});

// ---------------------------------------------------------------------------
// Field helpers
// ---------------------------------------------------------------------------

function Field({
  label,
  required,
  error,
  children,
}: {
  label: string;
  required?: boolean | undefined;
  error?: string | undefined;
  children: ReactNode;
}) {
  const { s } = useStyles();
  return (
    <View style={s.field}>
      <Text style={s.label}>
        {label}
        {required ? <Text style={s.required}>{' *'}</Text> : null}
      </Text>
      {children}
      {error ? (
        <Text style={s.error} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

function useFieldError(bind: string): string | undefined {
  const form = useContext(FormContext);
  const { tx } = useI18n();
  return form?.invalid.has(bind) ? tx.fieldRequired : undefined;
}

type Option = { label: string; value: string };

// ---------------------------------------------------------------------------
// Text-like inputs
// ---------------------------------------------------------------------------

export const TextInput = memo(function TextInput({ c }: NodeProps<'TextInput'>) {
  const { t, s } = useStyles();
  const [value, setValue] = useBind<string>(c.bind);
  const error = useFieldError(c.bind);
  return (
    <Field label={c.label} required={c.required} error={error}>
      <RNTextInput
        style={[s.input, error ? s.inputError : null]}
        value={typeof value === 'string' ? value : ''}
        onChangeText={setValue}
        placeholder={c.placeholder}
        placeholderTextColor={t.colors.textMuted}
        accessibilityLabel={c.label}
        autoCapitalize="none"
      />
    </Field>
  );
});

export const TextArea = memo(function TextArea({ c }: NodeProps<'TextArea'>) {
  const { t, s } = useStyles();
  const [value, setValue] = useBind<string>(c.bind);
  const rows = c.rows ?? 3;
  return (
    <Field label={c.label}>
      <RNTextInput
        style={[s.input, { minHeight: 22 * rows + spacing.md, textAlignVertical: 'top' }]}
        multiline
        numberOfLines={rows}
        value={typeof value === 'string' ? value : ''}
        onChangeText={setValue}
        placeholderTextColor={t.colors.textMuted}
        accessibilityLabel={c.label}
      />
    </Field>
  );
});

export function clampNumber(n: number, min?: number, max?: number): number {
  let v = n;
  if (min !== undefined) v = Math.max(min, v);
  if (max !== undefined) v = Math.min(max, v);
  return v;
}

/** Round to the step grid anchored at `min` (avoids 0.1 + 0.2 style float noise). */
export function snapToStep(value: number, min: number, step: number): number {
  const steps = Math.round((value - min) / step);
  const decimals = (String(step).split('.')[1] ?? '').length;
  return Number((min + steps * step).toFixed(decimals));
}

export const NumberInput = memo(function NumberInput({ c }: NodeProps<'NumberInput'>) {
  const { tx } = useI18n();
  const { t, s } = useStyles();
  const [value, setValue] = useBind<number>(c.bind);
  const step = c.step ?? 1;
  const [text, setText] = useState(value === undefined ? '' : String(value));
  // keep the text in sync with outside changes (agent updates, other inputs)
  useEffect(() => {
    setText((prev) => {
      const parsed = prev.trim() === '' ? undefined : Number(prev);
      return parsed === value || (value === undefined && prev.trim() === '') ? prev : value === undefined ? '' : String(value);
    });
  }, [value]);

  const commit = (raw: string) => {
    setText(raw);
    if (raw.trim() === '') return setValue(undefined);
    const n = Number(raw.replace(/,/g, ''));
    if (Number.isFinite(n)) setValue(n);
  };
  const bump = (dir: 1 | -1) => {
    const base = typeof value === 'number' ? value : (c.min ?? 0);
    const next = clampNumber(typeof value === 'number' ? base + dir * step : base, c.min, c.max);
    const snapped = Number(next.toFixed((String(step).split('.')[1] ?? '').length));
    setText(String(snapped));
    setValue(snapped);
  };
  const onBlur = () => {
    if (typeof value === 'number') {
      const clamped = clampNumber(value, c.min, c.max);
      if (clamped !== value) {
        setValue(clamped);
        setText(String(clamped));
      }
    }
  };
  return (
    <Field label={c.label}>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <Touch onPress={() => bump(-1)} label={tx.decrease(c.label)} style={s.stepBtn}>
          <IconGlyph name="minus" size={16} color={t.colors.text} />
        </Touch>
        <RNTextInput
          style={[s.input, { flex: 1, textAlign: 'center' }]}
          keyboardType="decimal-pad"
          value={text}
          onChangeText={commit}
          onBlur={onBlur}
          accessibilityLabel={c.label}
          accessibilityValue={{ min: c.min, max: c.max, now: typeof value === 'number' ? value : undefined }}
        />
        <Touch onPress={() => bump(1)} label={tx.increase(c.label)} style={s.stepBtn}>
          <IconGlyph name="plus" size={16} color={t.colors.text} />
        </Touch>
      </View>
    </Field>
  );
});

// ---------------------------------------------------------------------------
// Boolean / choice inputs
// ---------------------------------------------------------------------------

function CheckBox({ checked, round }: { checked: boolean; round?: boolean }) {
  const { t, s } = useStyles();
  return (
    <View
      style={[
        s.box,
        { borderRadius: round ? 11 : 5 },
        checked ? { backgroundColor: t.colors.primary, borderColor: t.colors.primary } : null,
      ]}
    >
      {checked ? round ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.colors.primaryText }} /> : <IconGlyph name="check" size={14} color={t.colors.primaryText} /> : null}
    </View>
  );
}

export const Checkbox = memo(function Checkbox({ c }: NodeProps<'Checkbox'>) {
  const { s } = useStyles();
  const [value, setValue] = useBind<boolean>(c.bind);
  const checked = value === true;
  return (
    <Touch role="checkbox" checked={checked} label={c.label} onPress={() => setValue(!checked)} style={s.optionRow}>
      <CheckBox checked={checked} />
      <Text style={s.optionText}>{c.label}</Text>
    </Touch>
  );
});

function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

export const CheckboxList = memo(function CheckboxList({ c }: NodeProps<'CheckboxList'>) {
  const { s } = useStyles();
  const [value, setValue] = useBind<string[]>(c.bind);
  const selected = asStringArray(value);
  const toggle = (v: string) => {
    const next = new Set(selected);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    // catalog order keeps the value stable regardless of tap order
    setValue(c.options.map((o) => o.value).filter((x) => next.has(x)));
  };
  return (
    <View accessibilityRole="list">
      {c.options.map((o) => {
        const checked = selected.includes(o.value);
        return (
          <Touch key={o.value} role="checkbox" checked={checked} label={o.label} onPress={() => toggle(o.value)} style={s.optionRow}>
            <CheckBox checked={checked} />
            <Text style={s.optionText}>{o.label}</Text>
          </Touch>
        );
      })}
    </View>
  );
});

export const RadioList = memo(function RadioList({ c }: NodeProps<'RadioList'>) {
  const { s } = useStyles();
  const [value, setValue] = useBind<string>(c.bind);
  return (
    <View accessibilityRole="radiogroup">
      {c.options.map((o) => {
        const checked = value === o.value;
        return (
          <Touch key={o.value} role="radio" checked={checked} selected={checked} label={o.label} onPress={() => setValue(o.value)} style={s.optionRow}>
            <CheckBox checked={checked} round />
            <Text style={s.optionText}>{o.label}</Text>
          </Touch>
        );
      })}
    </View>
  );
});

export const Switch = memo(function Switch({ c }: NodeProps<'Switch'>) {
  const { t, s } = useStyles();
  const [value, setValue] = useBind<boolean>(c.bind);
  return (
    <View style={[s.optionRow, { justifyContent: 'space-between' }]}>
      <Text style={s.optionText}>{c.label}</Text>
      <RNSwitch
        value={value === true}
        onValueChange={setValue}
        accessibilityLabel={c.label}
        trackColor={{ false: t.colors.borderStrong, true: t.colors.primary }}
        thumbColor="#FFFFFF"
      />
    </View>
  );
});

export const SegmentedControl = memo(function SegmentedControl({ c }: NodeProps<'SegmentedControl'>) {
  const { s } = useStyles();
  const [value, setValue] = useBind<string>(c.bind);
  const body = (
    <View style={s.segWrap} accessibilityRole="tablist">
      {c.options.map((o) => {
        const active = value === o.value;
        return (
          <Touch key={o.value} role="tab" selected={active} label={o.label} onPress={() => setValue(o.value)} style={[s.seg, active ? s.segActive : null]}>
            <Text style={[s.segText, active ? s.segTextActive : null]}>{o.label}</Text>
          </Touch>
        );
      })}
    </View>
  );
  return c.options.length > 4 ? (
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      {body}
    </ScrollView>
  ) : (
    body
  );
});

function SelectTrigger({ label, display, onPress }: { label: string; display: string | undefined; onPress: () => void }) {
  const { tx } = useI18n();
  const { t, s } = useStyles();
  return (
    <Touch onPress={onPress} label={tx.selectLabel(label, display ?? tx.notSelected)} hint={tx.pickFromList} style={[s.input, { flexDirection: 'row', alignItems: 'center', gap: spacing.sm }]}>
      <Text style={[s.selectText, display === undefined ? s.placeholder : null]} numberOfLines={1}>
        {display ?? tx.pleaseSelect}
      </Text>
      <IconGlyph name="chevron-down" size={16} color={t.colors.textMuted} />
    </Touch>
  );
}

function OptionRow({ option, checked, onPress, round }: { option: Option; checked: boolean; onPress: () => void; round?: boolean }) {
  const { s } = useStyles();
  return (
    <Touch role={round ? 'radio' : 'checkbox'} checked={checked} label={option.label} onPress={onPress} style={s.optionRow}>
      <CheckBox checked={checked} round={round} />
      <Text style={s.optionText}>{option.label}</Text>
    </Touch>
  );
}

export const Select = memo(function Select({ c }: NodeProps<'Select'>) {
  const [value, setValue] = useBind<string>(c.bind);
  const [open, setOpen] = useState(false);
  const current = c.options.find((o) => o.value === value);
  return (
    <Field label={c.label}>
      <SelectTrigger label={c.label} display={current?.label} onPress={() => setOpen(true)} />
      <Sheet visible={open} onClose={() => setOpen(false)} title={c.label}>
        {c.options.map((o) => (
          <OptionRow
            key={o.value}
            option={o}
            round
            checked={o.value === value}
            onPress={() => {
              setValue(o.value);
              setOpen(false);
            }}
          />
        ))}
      </Sheet>
    </Field>
  );
});

export const MultiSelect = memo(function MultiSelect({ c }: NodeProps<'MultiSelect'>) {
  const { tx } = useI18n();
  const [value, setValue] = useBind<string[]>(c.bind);
  const [open, setOpen] = useState(false);
  const selected = asStringArray(value);
  const display = selected.length
    ? c.options
        .filter((o) => selected.includes(o.value))
        .map((o) => o.label)
        .join(', ')
    : undefined;
  const toggle = (v: string) => {
    const next = new Set(selected);
    if (next.has(v)) next.delete(v);
    else next.add(v);
    // keep catalog order so the value is stable regardless of tap order
    setValue(c.options.map((o) => o.value).filter((x) => next.has(x)));
  };
  const { s } = useStyles();
  return (
    <Field label={c.label}>
      <SelectTrigger label={c.label} display={display} onPress={() => setOpen(true)} />
      <Sheet visible={open} onClose={() => setOpen(false)} title={c.label}>
        {c.options.map((o) => (
          <OptionRow key={o.value} option={o} checked={selected.includes(o.value)} onPress={() => toggle(o.value)} />
        ))}
        <Touch onPress={() => setOpen(false)} label={tx.done} style={[s.button, { marginTop: spacing.md, backgroundColor: 'transparent', borderColor: 'transparent' }]}>
          <Text style={s.buttonText}>{tx.done}</Text>
        </Touch>
      </Sheet>
    </Field>
  );
});

// ---------------------------------------------------------------------------
// Slider (no native dependency: PanResponder over a plain View)
// ---------------------------------------------------------------------------

const THUMB = 24;

export const Slider = memo(function Slider({ c }: NodeProps<'Slider'>) {
  const { s } = useStyles();
  const [value, setValue] = useBind<number>(c.bind);
  const step = c.step ?? 1;
  const span = c.max - c.min;
  const current = clampNumber(typeof value === 'number' ? value : c.min, c.min, c.max);
  const [width, setWidth] = useState(0);

  const live = useRef({ min: c.min, max: c.max, step, width, setValue });
  live.current = { min: c.min, max: c.max, step, width, setValue };

  const setFromX = useCallback((x: number) => {
    const { min, max, step: st, width: w, setValue: set } = live.current;
    const usable = Math.max(1, w - THUMB);
    const ratio = Math.min(1, Math.max(0, (x - THUMB / 2) / usable));
    set(clampNumber(snapToStep(min + ratio * (max - min), min, st), min, max));
  }, []);

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        // a horizontal drag on the slider must not be stolen by the chat list
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (e) => setFromX(e.nativeEvent.locationX),
        onPanResponderMove: (e) => setFromX(e.nativeEvent.locationX),
      }),
    [setFromX],
  );

  const onAccessibilityAction = (e: AccessibilityActionEvent) => {
    const dir = e.nativeEvent.actionName === 'increment' ? 1 : -1;
    setValue(clampNumber(snapToStep(current + dir * step, c.min, step), c.min, c.max));
  };

  const ratio = span > 0 ? (current - c.min) / span : 0;
  const left = ratio * Math.max(0, width - THUMB);
  return (
    <Field label={c.label}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={s.label}>{c.min}</Text>
        <Text style={[s.label, { fontFamily: sans.bold }]}>{current}</Text>
        <Text style={s.label}>{c.max}</Text>
      </View>
      <View
        style={{ height: 44, justifyContent: 'center' }}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={c.label}
        accessibilityValue={{ min: c.min, max: c.max, now: current }}
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={onAccessibilityAction}
        {...responder.panHandlers}
      >
        <View style={s.sliderTrack} pointerEvents="none">
          <View style={[s.sliderFill, { width: left + THUMB / 2 }]} />
        </View>
        <View pointerEvents="none" style={[s.sliderThumb, { left }]} />
      </View>
    </Field>
  );
});

// ---------------------------------------------------------------------------
// Date / time
// ---------------------------------------------------------------------------

function DateTrigger({ label, iso, onPress }: { label: string; iso: string | undefined; onPress: () => void }) {
  const { lang } = useI18n();
  const d = parseIsoDate(iso);
  return <SelectTrigger label={label} display={d ? formatDateKo(d, undefined, lang) : undefined} onPress={onPress} />;
}

export const DateInput = memo(function DateInput({ c }: NodeProps<'DateInput'>) {
  const [value, setValue] = useBind<string>(c.bind);
  const [open, setOpen] = useState(false);
  const iso = typeof value === 'string' ? value.slice(0, 10) : undefined;
  return (
    <Field label={c.label}>
      <DateTrigger label={c.label} iso={iso} onPress={() => setOpen(true)} />
      <DatePickerSheet
        visible={open}
        value={iso}
        title={c.label}
        onClose={() => setOpen(false)}
        onPick={(d) => {
          setValue(d);
          setOpen(false);
        }}
        onClear={() => {
          setValue(undefined);
          setOpen(false);
        }}
      />
    </Field>
  );
});

/** `0930` / `9:30` / `930` -> "09:30"; null when not a valid 24h time. */
export function normalizeTime(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 3 || digits.length > 4) return null;
  const h = Number(digits.length === 3 ? digits.slice(0, 1) : digits.slice(0, 2));
  const m = Number(digits.slice(-2));
  if (h > 23 || m > 59) return null;
  return `${pad2(h)}:${pad2(m)}`;
}

function TimeField({ label, value, onChange }: { label: string; value: string | undefined; onChange: (v: string | undefined) => void }) {
  const { tx } = useI18n();
  const { t, s } = useStyles();
  const [text, setText] = useState(value ?? '');
  useEffect(() => {
    if (value !== undefined) setText(value);
  }, [value]);
  const bad = text.length > 0 && normalizeTime(text) === null && text.replace(/\D/g, '').length >= 4;
  return (
    <View style={{ gap: spacing.xs }}>
      <RNTextInput
        style={[s.input, bad ? s.inputError : null]}
        value={text}
        keyboardType="number-pad"
        placeholder={tx.timePlaceholder}
        placeholderTextColor={t.colors.textMuted}
        maxLength={5}
        accessibilityLabel={label}
        onChangeText={(raw) => {
          setText(raw);
          if (raw === '') return onChange(undefined);
          const n = normalizeTime(raw);
          if (n && raw.replace(/\D/g, '').length >= 3) onChange(n);
        }}
        onBlur={() => {
          const n = normalizeTime(text);
          if (n) setText(n);
        }}
      />
      {bad ? <Text style={s.error}>{tx.timeInvalid}</Text> : null}
    </View>
  );
}

export const TimeInput = memo(function TimeInput({ c }: NodeProps<'TimeInput'>) {
  const [value, setValue] = useBind<string>(c.bind);
  return (
    <Field label={c.label}>
      <TimeField label={c.label} value={typeof value === 'string' ? value : undefined} onChange={setValue} />
    </Field>
  );
});

export const DateTimeInput = memo(function DateTimeInput({ c }: NodeProps<'DateTimeInput'>) {
  const { tx } = useI18n();
  const [value, setValue] = useBind<string>(c.bind);
  const [open, setOpen] = useState(false);
  const parsed = typeof value === 'string' ? parseDateLike(value) : null;
  // the pieces are kept locally so one half can be filled before the other
  const [dateIso, setDateIso] = useState<string | undefined>(parsed ? toIsoDate(parsed) : undefined);
  const [time, setTime] = useState<string | undefined>(parsed ? `${pad2(parsed.getHours())}:${pad2(parsed.getMinutes())}` : undefined);

  const compose = (d: string | undefined, tm: string | undefined) => {
    if (!d || !tm) return;
    const date = parseIsoDate(d);
    if (!date) return;
    const [h, m] = tm.split(':').map(Number);
    date.setHours(h ?? 0, m ?? 0, 0, 0);
    setValue(toLocalIso(date));
  };
  return (
    <Field label={c.label}>
      <DateTrigger label={tx.dateOf(c.label)} iso={dateIso} onPress={() => setOpen(true)} />
      <TimeField
        label={tx.timeOf(c.label)}
        value={time}
        onChange={(tm) => {
          setTime(tm);
          if (tm === undefined) setValue(undefined);
          else compose(dateIso, tm);
        }}
      />
      <DatePickerSheet
        visible={open}
        value={dateIso}
        title={c.label}
        onClose={() => setOpen(false)}
        onPick={(d) => {
          setDateIso(d);
          setOpen(false);
          compose(d, time);
        }}
        onClear={() => {
          setDateIso(undefined);
          setValue(undefined);
          setOpen(false);
        }}
      />
    </Field>
  );
});

export interface DateRangeValue {
  start?: string;
  end?: string;
}

export const DateRangeInput = memo(function DateRangeInput({ c }: NodeProps<'DateRangeInput'>) {
  const { tx } = useI18n();
  const [value, setValue] = useBind<DateRangeValue>(c.bind);
  const [editing, setEditing] = useState<'start' | 'end' | null>(null);
  const range: DateRangeValue = value && typeof value === 'object' ? value : {};
  const pick = (which: 'start' | 'end', d: string) => {
    const next: DateRangeValue = { ...range, [which]: d };
    // keep start <= end: the edited side wins, the other follows
    if (next.start && next.end && next.end < next.start) {
      if (which === 'start') next.end = d;
      else next.start = d;
    }
    setValue(next);
    setEditing(null);
  };
  return (
    <Field label={c.label}>
      <View style={{ flexDirection: 'row', gap: spacing.sm }}>
        <View style={{ flex: 1 }}>
          <DateTrigger label={tx.startOf(c.label)} iso={range.start} onPress={() => setEditing('start')} />
        </View>
        <View style={{ flex: 1 }}>
          <DateTrigger label={tx.endOf(c.label)} iso={range.end} onPress={() => setEditing('end')} />
        </View>
      </View>
      <DatePickerSheet
        visible={editing !== null}
        value={editing ? range[editing] : undefined}
        title={editing === 'end' ? tx.endOf(c.label) : tx.startOf(c.label)}
        onClose={() => setEditing(null)}
        onPick={(d) => editing && pick(editing, d)}
        {...(editing
          ? {
              onClear: () => {
                const next = { ...range };
                delete next[editing];
                setValue(next);
                setEditing(null);
              },
            }
          : {})}
      />
    </Field>
  );
});

// ---------------------------------------------------------------------------
// File input
// ---------------------------------------------------------------------------

export const FileInput = memo(function FileInput({ c }: NodeProps<'FileInput'>) {
  const { tx } = useI18n();
  const { t, s } = useStyles();
  const { pickFile } = useRenderer();
  const [value, setValue] = useBind<PickedFile>(c.bind);
  const [error, setError] = useState<string | undefined>();
  const pick = async () => {
    if (!pickFile) return;
    try {
      setError(undefined);
      const f = await pickFile(c.accept ? { accept: c.accept } : {});
      if (f) setValue(f);
    } catch {
      setError(tx.fileFetchFailed);
    }
  };
  const tone = toneColors(t, 'neutral');
  return (
    <Field label={c.label} error={error ?? (pickFile ? undefined : tx.filePickUnavailable)}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
        <Touch
          onPress={() => void pick()}
          disabled={!pickFile}
          label={value ? tx.fileWithName(c.label, value.name) : tx.pickFileLabel(c.label)}
          style={[s.button, { backgroundColor: tone.bg, borderColor: tone.border }]}
        >
          <IconGlyph name="upload" size={16} color={tone.fg} />
          <Text style={[s.buttonText, { color: tone.fg }]}>{value ? tx.pickAgain : tx.pickFile}</Text>
        </Touch>
        {value ? (
          <>
            <Text style={[s.optionText, { flex: 1 }]} numberOfLines={1}>
              {value.name}
            </Text>
            <Touch onPress={() => setValue(undefined)} label={tx.removeFile} hitSlop={12}>
              <IconGlyph name="close" size={16} color={t.colors.textMuted} />
            </Touch>
          </>
        ) : null}
      </View>
    </Field>
  );
});
