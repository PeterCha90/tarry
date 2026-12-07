/**
 * The only module that imports Astryx. Catalog components use these wrappers, so the rest of the
 * renderer never depends on Astryx's API (and the design system can be swapped in one place).
 *
 * Tone vocabulary is the catalog's (`neutral | info | success | warning | danger`); it is mapped to
 * Astryx's vocabulary here.
 */
import type { ReactNode } from 'react';
import { Avatar } from '@astryxdesign/core/Avatar';
import { AvatarGroup } from '@astryxdesign/core/AvatarGroup';
import { Badge } from '@astryxdesign/core/Badge';
import { Banner } from '@astryxdesign/core/Banner';
import { Blockquote } from '@astryxdesign/core/Blockquote';
import { Button } from '@astryxdesign/core/Button';
import { Card } from '@astryxdesign/core/Card';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Divider } from '@astryxdesign/core/Divider';
import { EmptyState } from '@astryxdesign/core/EmptyState';
import { Heading } from '@astryxdesign/core/Heading';
import { InfoTip } from '@astryxdesign/core/InfoTip';
import { ProgressBar } from '@astryxdesign/core/ProgressBar';
import { Skeleton } from '@astryxdesign/core/Skeleton';
import { Spinner } from '@astryxdesign/core/Spinner';
import { StatusDot } from '@astryxdesign/core/StatusDot';
import { Switch } from '@astryxdesign/core/Switch';
import type { Tone } from '@tarry/shared/tokens';
import { useI18n } from './i18n.js';

export type { Tone };

const BADGE_VARIANT = { neutral: 'neutral', info: 'info', success: 'success', warning: 'warning', danger: 'error' } as const;
const BANNER_STATUS = { neutral: 'info', info: 'info', success: 'success', warning: 'warning', danger: 'error' } as const;
const CARD_VARIANT = { neutral: 'default', info: 'blue', success: 'green', warning: 'yellow', danger: 'red' } as const;

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export function UiButton(props: {
  label: string;
  variant?: ButtonVariant;
  onClick?: () => void;
  type?: 'button' | 'submit';
  icon?: ReactNode;
  isDisabled?: boolean;
  isIconOnly?: boolean;
  size?: 'sm' | 'md';
}) {
  const { variant = 'secondary', onClick, type = 'button', ...rest } = props;
  return (
    <Button
      {...rest}
      type={type}
      variant={variant === 'danger' ? 'destructive' : variant}
      {...(onClick ? { onClick: () => onClick() } : {})}
    />
  );
}

export function UiCard({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return <Card variant={CARD_VARIANT[tone]}>{children}</Card>;
}

export function UiBadge({ text, tone = 'neutral', icon }: { text: string; tone?: Tone; icon?: ReactNode }) {
  return <Badge label={text} variant={BADGE_VARIANT[tone]} {...(icon ? { icon } : {})} />;
}

export function UiBanner(props: { tone: Tone; title: string; body?: string | undefined; action?: ReactNode }) {
  return (
    <Banner
      status={BANNER_STATUS[props.tone]}
      title={props.title}
      {...(props.body ? { description: props.body } : {})}
      {...(props.action ? { endContent: props.action } : {})}
      collapsible={false}
    />
  );
}

export function UiDivider({ label }: { label?: string | undefined }) {
  return <Divider {...(label ? { label } : {})} />;
}

export function UiHeading({ level, children }: { level: 1 | 2 | 3 | 4; children: ReactNode }) {
  return <Heading level={level}>{children}</Heading>;
}

export function UiSpinner({ label }: { label?: string | undefined }) {
  const { tx } = useI18n();
  return <Spinner aria-label={label ?? tx.loading} {...(label ? { label } : {})} />;
}

export function UiSkeleton({ width = '100%', height = 14 }: { width?: number | string; height?: number | string }) {
  return <Skeleton width={width} height={height} />;
}

export function UiProgress(props: { value: number; label: string; hideLabel?: boolean; tone?: Tone }) {
  const variant = ({ danger: 'error', neutral: 'neutral', info: 'accent', success: 'success', warning: 'warning' } as const)[props.tone ?? 'info'];
  return (
    <ProgressBar
      label={props.label}
      value={props.value}
      max={100}
      variant={variant}
      hasValueLabel
      isLabelHidden={props.hideLabel ?? false}
    />
  );
}

export type StatusKind = 'online' | 'offline' | 'busy' | 'error';
const STATUS_VARIANT = { online: 'success', offline: 'neutral', busy: 'warning', error: 'error' } as const;
export function UiStatusDot({ status, label }: { status: StatusKind; label: string }) {
  return <StatusDot variant={STATUS_VARIANT[status]} label={label} />;
}

export function UiAvatar({ name, src, size = 'md' }: { name: string; src?: string | undefined; size?: 'sm' | 'md' | 'lg' }) {
  return <Avatar name={name} size={size} tooltip={false} {...(src ? { src } : {})} />;
}

export function UiAvatarGroup({ people, max = 4 }: { people: ReadonlyArray<{ name: string; src?: string | undefined }>; max?: number }) {
  const shown = people.slice(0, max);
  return (
    <AvatarGroup>
      {shown.map((p, i) => (
        <Avatar key={`${p.name}-${i}`} name={p.name} tooltip={false} {...(p.src ? { src: p.src } : {})} />
      ))}
    </AvatarGroup>
  );
}

export function UiSwitch(props: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return <Switch label={props.label} value={props.value} onChange={(v) => props.onChange(v)} />;
}

export function UiCollapsible(props: { trigger: ReactNode; defaultOpen?: boolean; children: ReactNode }) {
  return (
    <Collapsible trigger={props.trigger} defaultIsOpen={props.defaultOpen ?? true}>
      {props.children}
    </Collapsible>
  );
}

export function UiInfoTip({ text }: { text: string }) {
  const { tx } = useI18n();
  return <InfoTip content={text} label={tx.moreInfo} />;
}

export function UiEmptyState(props: { title: string; description?: string | undefined; action?: ReactNode }) {
  return (
    <EmptyState
      title={props.title}
      isCompact
      {...(props.description ? { description: props.description } : {})}
      {...(props.action ? { actions: props.action } : {})}
    />
  );
}

export function UiQuote({ text, source }: { text: string; source?: string | undefined }) {
  return <Blockquote {...(source ? { cite: source } : {})}>{text}</Blockquote>;
}
