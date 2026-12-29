import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
  type Ref,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { t as tr } from '../i18n';
import { receivedFraction, receiving } from '../lib/receiving';
import { dogById } from '../assets/dogs';
import { Icon, type IconName } from './Icon';

export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
const cx = (...p: (string | false | null | undefined)[]) => p.filter(Boolean).join(' ');

// ---- Button -----------------------------------------------------------------------------

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  icon?: IconName;
  loading?: boolean;
  ref?: React.Ref<HTMLButtonElement>;
};

export function Button({ variant = 'secondary', size = 'md', icon, loading, children, className, disabled, type = 'button', ...rest }: ButtonProps) {
  return (
    <button type={type} className={cx('btn', `btn-${variant}`, `btn-${size}`, className)} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading ? <Spinner size={14} /> : icon ? <Icon name={icon} size={size === 'sm' ? 14 : 16} /> : null}
      {children}
    </button>
  );
}

export function IconButton({ icon, label, size = 18, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; size?: number; ref?: React.Ref<HTMLButtonElement> }) {
  return (
    <button type="button" className={cx('icon-btn', className)} aria-label={label} title={label} {...rest}>
      <Icon name={icon} size={size} />
    </button>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  const { t } = useTranslation();
  return <span className="spinner" style={{ width: size, height: size }} role="status" aria-label={t('common.loading')} />;
}

// ---- Surfaces ---------------------------------------------------------------------------

export function Card({ children, className, pad = true, ...rest }: { children: ReactNode; className?: string; pad?: boolean } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cx('card', pad && 'card-pad', className)} {...rest}>
      {children}
    </div>
  );
}

export function Badge({ tone = 'neutral', children, icon }: { tone?: Tone; children: ReactNode; icon?: IconName }) {
  return (
    <span className={cx('badge', `badge-${tone}`)}>
      {icon && <Icon name={icon} size={12} />}
      {children}
    </span>
  );
}

export function StatusDot({ status }: { status: 'online' | 'offline' | 'busy' | 'error' }) {
  return <span className={cx('dot', `dot-${status}`)} aria-hidden="true" />;
}

export function Banner({ tone = 'info', icon, title, children, action }: { tone?: Tone; icon?: IconName; title?: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className={cx('banner', `banner-${tone}`)} role={tone === 'danger' || tone === 'warning' ? 'alert' : 'status'}>
      {icon && <Icon name={icon} size={18} />}
      <div className="banner-body">
        {title && <strong>{title}</strong>}
        {children && <span>{children}</span>}
      </div>
      {action}
    </div>
  );
}

export function EmptyState({ icon, title, hint, action }: { icon: IconName; title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={26} />
      </div>
      <h3>{title}</h3>
      {hint && <p>{hint}</p>}
      {action}
    </div>
  );
}

// ---- Form -------------------------------------------------------------------------------

export function Field({ label, hint, error, children, htmlFor }: { label: string; hint?: string; error?: string | null; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="field">
      <label className="field-label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="field-hint">{hint}</p>
      ) : null}
    </div>
  );
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx('input', className)} {...rest} />;
}
export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) {
  return <textarea className={cx('input', 'textarea', className)} {...rest} />;
}
export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx('input', 'select', className)} {...rest}>
      {children}
    </select>
  );
}

export function SearchInput({ value, onChange, placeholder, label, disabled }: { value: string; onChange: (v: string) => void; placeholder?: string; label?: string; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="search">
      <Icon name="search" size={16} />
      <input type="search" disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? t('common.search')} aria-label={label ?? t('common.search')} />
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={cx('switch', checked && 'switch-on')} onClick={() => onChange(!checked)}>
      <span className="switch-knob" />
    </button>
  );
}

// ---- Tabs / segmented -------------------------------------------------------------------

export interface TabItem<T extends string> {
  id: T;
  label: string;
  count?: number;
}

export function Tabs<T extends string>({ items, value, onChange, label }: { items: TabItem<T>[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {items.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id} className={cx('tab', value === t.id && 'tab-active')} onClick={() => onChange(t.id)}>
          {t.label}
          {t.count !== undefined && <span className="tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({ items, value, onChange, label }: { items: { id: T; label: string }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {items.map((i) => (
        <button key={i.id} type="button" role="radio" aria-checked={value === i.id} className={cx('seg', value === i.id && 'seg-active')} onClick={() => onChange(i.id)}>
          {i.label}
        </button>
      ))}
    </div>
  );
}

// ---- Avatar -----------------------------------------------------------------------------

export function Avatar({ presetId, size = 40, alt = '' }: { presetId?: string | null; size?: number; alt?: string }) {
  const src = dogById(presetId)?.src || dogById('dog-01')?.src;
  return <img className="avatar" src={src} alt={alt} width={size} height={size} style={{ width: size, height: size }} />;
}

// ---- Modal ------------------------------------------------------------------------------

export function Modal({ open, title, onClose, children, footer, width = 480 }: { open: boolean; title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number }) {
  const { t } = useTranslation();
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>('input,select,textarea,button:not(.modal-close)');
    (first ?? ref.current)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'Tab' && ref.current) {
        const f = [...ref.current.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex="0"]')];
        if (!f.length) return;
        const a = f[0]!;
        const z = f[f.length - 1]!;
        if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); }
        else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      prev?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} style={{ maxWidth: width }}>
        <header className="modal-head">
          <h2 id={titleId}>{title}</h2>
          <IconButton icon="x" label={t('common.close')} className="modal-close" onClick={onClose} />
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({ open, title, message, confirmLabel, tone = 'danger', onConfirm, onClose }: { open: boolean; title: string; message: ReactNode; confirmLabel?: string; tone?: 'danger' | 'primary'; onConfirm: () => void | Promise<void>; onClose: () => void }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      open={open}
      title={title}
      onClose={() => { setError(null); onClose(); }}
      width={420}
      footer={
        <>
          <Button variant="ghost" onClick={() => { setError(null); onClose(); }}>{t('common.cancel')}</Button>
          <Button
            variant={tone}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try { await onConfirm(); onClose(); } catch (e) { setError(errMessage(e)); } finally { setBusy(false); }
            }}
          >
            {confirmLabel ?? t('common.confirm')}
          </Button>
        </>
      }
    >
      <div className="muted">{message}</div>
      {error && <p className="field-error" role="alert">{error}</p>}
    </Modal>
  );
}

// ---- Toasts -----------------------------------------------------------------------------

interface ToastItem { id: number; tone: Tone; text: string }
interface ToastApi { show(text: string, tone?: Tone): void }
const ToastCtx = createContext<ToastApi>({ show: () => {} });

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const idRef = useRef(0);
  const show = useCallback((text: string, tone: Tone = 'success') => {
    const id = ++idRef.current;
    setItems((l) => [...l, { id, tone, text }]);
    setTimeout(() => setItems((l) => l.filter((t) => t.id !== id)), 3800);
  }, []);
  const api = useMemo(() => ({ show }), [show]);
  return (
    <ToastCtx.Provider value={api}>
      {children}
      <div className="toasts" aria-live="polite">
        <ReceivingPill />
        {items.map((t) => (
          <div key={t.id} className={cx('toast', `toast-${t.tone}`)} role="status">
            <Icon name={t.tone === 'danger' ? 'alert' : 'check'} size={16} />
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** How long a fetch must run before the pill shows: a thumbnail or a small file never flashes it. */
const RECEIVING_DELAY_MS = 400;

/**
 * Shown above the toasts while files are fetched from the relay. The fetch runs in the background and the pill
 * lets clicks through, so the app stays in use: this only says that it is happening and how far it is.
 */
function ReceivingPill() {
  const { t } = useTranslation();
  const files = useSyncExternalStore(receiving.subscribe, receiving.getSnapshot);
  const active = files.length > 0;
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return;
    }
    const timer = setTimeout(() => setShown(true), RECEIVING_DELAY_MS);
    return () => clearTimeout(timer);
  }, [active]);
  const first = files[0];
  if (!shown || !first) return null;
  const fraction = receivedFraction(files);
  const percent = fraction === null ? null : Math.round(fraction * 100);
  const label = files.length > 1 ? t('storage.receivingMany', { count: files.length }) : first.name ? t('storage.receiving', { name: first.name }) : t('storage.receivingUnnamed');
  return (
    <div className="toast receiving-pill" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} {...(percent === null ? {} : { 'aria-valuenow': percent })}>
      <span className="receiving-name">{label}</span>
      <span className="upload-bar">
        <span className="upload-bar-fill" style={{ width: `${percent ?? 0}%` }} />
      </span>
      {percent === null ? null : <span className="receiving-percent">{percent}%</span>}
    </div>
  );
}

export function useToast(): ToastApi {
  return useContext(ToastCtx);
}

// ---- helpers ----------------------------------------------------------------------------

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <header className="page-head">
      <h1>{title}</h1>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function errMessage(e: unknown, fallback?: string): string {
  return e instanceof Error && e.message ? e.message : (fallback ?? tr('common.genericError'));
}
