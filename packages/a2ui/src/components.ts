/**
 * One zod schema per component in docs/UI-CATALOG.md. Props are exactly those listed
 * there (schemas are .strict(): unknown props, including any color/style prop, are rejected).
 * Optional props carry a `?` in the catalog or have an obvious default (documented inline).
 */
import { z } from 'zod';
import { ActionSchema } from './actions.js';
import { MAX_CHART_ROWS } from './constants.js';
import {
  AlignSchema,
  BindPathSchema,
  ComponentIdSchema as Ref,
  DynListSchema,
  DynNumberSchema,
  DynRowsSchema,
  DynStringSchema,
  GapSchema,
  HttpsUrlSchema,
  IconNameSchema,
  IsoDateSchema,
  Iso8601Schema,
  MonthSchema,
  ToneSchema,
  BindingSchema,
} from './dyn.js';

const def = <N extends string, S extends z.ZodRawShape>(name: N, shape: S) =>
  z.object({ id: Ref, component: z.literal(name), ...shape }).strict();

const refs = z.array(Ref);
const option = z.object({ label: z.string(), value: z.string() }).strict();
const options = z.array(option).min(1);
const series = z.object({ key: z.string().min(1), label: z.string() }).strict();
const seriesList = z.array(series).min(1).max(10);
const key = z.string().min(1);

// ---- 3. Layout --------------------------------------------------------------
const Column = def('Column', { children: refs, gap: GapSchema.optional(), align: AlignSchema.optional() });
const Row = def('Row', {
  children: refs,
  gap: GapSchema.optional(),
  align: AlignSchema.optional(),
  wrap: z.boolean().optional(),
});
const Grid = def('Grid', { children: refs, columns: z.number().int().min(1).max(4).optional() });
const Card = def('Card', {
  child: Ref,
  title: z.string().optional(),
  subtitle: z.string().optional(),
  tone: ToneSchema.optional(),
});
const Section = def('Section', { title: z.string(), children: refs, collapsible: z.boolean().optional() });
const Divider = def('Divider', { label: z.string().optional() });
const Tabs = def('Tabs', { tabs: z.array(z.object({ label: z.string(), child: Ref }).strict()).min(1) });
const Carousel = def('Carousel', { children: refs });
const ScrollArea = def('ScrollArea', { child: Ref, maxHeight: GapSchema.optional() });

// ---- 4. Content -------------------------------------------------------------
const Text = def('Text', {
  text: DynStringSchema,
  variant: z.enum(['body', 'caption', 'label']).optional(),
  tone: ToneSchema.optional(),
});
const Heading = def('Heading', { text: DynStringSchema, level: z.number().int().min(1).max(4).optional() });
const Markdown = def('Markdown', { content: DynStringSchema });
const Code = def('Code', { code: DynStringSchema });
const CodeBlock = def('CodeBlock', {
  code: DynStringSchema,
  language: z.string().optional(),
  filename: z.string().optional(),
});
const Image = def('Image', {
  src: HttpsUrlSchema,
  alt: z.string().min(1, 'alt is required'),
  aspect: z.enum(['1:1', '4:3', '16:9']).optional(),
});
const Avatar = def('Avatar', { src: HttpsUrlSchema.optional(), name: z.string() });
const AvatarGroup = def('AvatarGroup', {
  people: z.array(z.object({ name: z.string(), src: HttpsUrlSchema.optional() }).strict()),
  max: z.number().int().positive().optional(),
});
const Badge = def('Badge', { text: z.string(), tone: ToneSchema.optional() });
const Chip = def('Chip', { text: z.string(), icon: IconNameSchema.optional(), removable: z.boolean().optional() });
const Icon = def('Icon', { name: IconNameSchema });
const Link = def('Link', { text: z.string(), url: HttpsUrlSchema });
const Timestamp = def('Timestamp', {
  value: Iso8601Schema,
  format: z.enum(['relative', 'date', 'datetime']).optional(),
});
const Quote = def('Quote', { text: z.string(), source: z.string().optional() });
const Citation = def('Citation', { title: z.string(), url: HttpsUrlSchema, snippet: z.string().optional() });
const KeyValue = def('KeyValue', {
  items: z.array(z.object({ label: z.string(), value: DynStringSchema }).strict()),
});
const EmptyState = def('EmptyState', { title: z.string(), description: z.string().optional(), action: Ref.optional() });
const Kbd = def('Kbd', { keys: z.array(z.string()).min(1) });

// ---- 5. Status & feedback ---------------------------------------------------
const Banner = def('Banner', {
  tone: ToneSchema,
  title: z.string(),
  body: z.string().optional(),
  action: Ref.optional(),
});
const ProgressBar = def('ProgressBar', {
  value: z.union([z.number().min(0).max(100), BindingSchema]),
  label: z.string().optional(),
});
const Spinner = def('Spinner', { label: z.string().optional() });
const Skeleton = def('Skeleton', { lines: z.number().int().min(1).max(6).optional() });
const StatusDot = def('StatusDot', { status: z.enum(['online', 'offline', 'busy', 'error']), label: z.string() });
const Timer = def('Timer', { until: Iso8601Schema.optional(), since: Iso8601Schema.optional() }).refine(
  (v) => (v.until === undefined) !== (v.since === undefined),
  { message: 'provide exactly one of `until` or `since`' },
);
const Stepper = def('Stepper', {
  steps: z.array(z.object({ label: z.string(), state: z.enum(['done', 'current', 'todo']) }).strict()).min(1),
});
const InfoTip = def('InfoTip', { text: z.string() });

// ---- 6. Inputs & actions ----------------------------------------------------
const Button = def('Button', {
  label: z.string(),
  action: ActionSchema,
  variant: z.enum(['primary', 'secondary', 'ghost', 'danger']).optional(),
});
const ButtonGroup = def('ButtonGroup', { children: refs });
const IconButton = def('IconButton', { icon: IconNameSchema, label: z.string().min(1, 'label is required (accessibility)'), action: ActionSchema });
const SegmentedControl = def('SegmentedControl', { options, bind: BindPathSchema });
const TextInput = def('TextInput', {
  label: z.string(),
  bind: BindPathSchema,
  placeholder: z.string().optional(),
  required: z.boolean().optional(),
});
const TextArea = def('TextArea', { label: z.string(), bind: BindPathSchema, rows: z.number().int().min(1).max(20).optional() });
const NumberInput = def('NumberInput', {
  label: z.string(),
  bind: BindPathSchema,
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().positive().optional(),
});
const Checkbox = def('Checkbox', { label: z.string(), bind: BindPathSchema });
const CheckboxList = def('CheckboxList', { options, bind: BindPathSchema });
const Switch = def('Switch', { label: z.string(), bind: BindPathSchema });
const RadioList = def('RadioList', { options, bind: BindPathSchema });
const Select = def('Select', { label: z.string(), options, bind: BindPathSchema });
const MultiSelect = def('MultiSelect', { label: z.string(), options, bind: BindPathSchema });
const Slider = def('Slider', {
  label: z.string(),
  bind: BindPathSchema,
  min: z.number(),
  max: z.number(),
  step: z.number().positive().optional(),
});
const DateInput = def('DateInput', { label: z.string(), bind: BindPathSchema });
const TimeInput = def('TimeInput', { label: z.string(), bind: BindPathSchema });
const DateTimeInput = def('DateTimeInput', { label: z.string(), bind: BindPathSchema });
const DateRangeInput = def('DateRangeInput', { label: z.string(), bind: BindPathSchema });
const FileInput = def('FileInput', { label: z.string(), accept: z.string().optional(), bind: BindPathSchema });
const Form = def('Form', { children: refs, submit: Ref });

// ---- 7. Lists & tables ------------------------------------------------------
const List = def('List', { items: DynListSchema, template: Ref });
const Table = def('Table', {
  columns: z
    .array(
      z
        .object({
          key,
          label: z.string(),
          align: z.enum(['left', 'center', 'right']).optional(),
          format: z.enum(['text', 'number', 'percent', 'currency', 'date', 'badge', 'bar']).optional(),
        })
        .strict(),
    )
    .min(1),
  rows: DynRowsSchema,
  maxRows: z.number().int().positive().max(MAX_CHART_ROWS).optional(),
});
type TreeNode = { label: string; children?: TreeNode[] };
const TreeNodeSchema: z.ZodType<TreeNode> = z.lazy(() =>
  z.object({ label: z.string(), children: z.array(TreeNodeSchema).optional() }).strict(),
);
const TreeList = def('TreeList', { nodes: z.array(TreeNodeSchema) });
const Pagination = def('Pagination', { page: DynNumberSchema, total: z.number().int().nonnegative() });

// ---- 8. Charts --------------------------------------------------------------
/** title + summary are mandatory on every chart (GUI-6). */
const chartCommon = {
  title: z.string().min(1, 'title is required for charts'),
  summary: z.string().min(1, 'summary is required for charts (1-2 sentence text summary)'),
  unit: z.string().optional(),
  height: z.enum(['sm', 'md', 'lg']).optional(),
  palette: z.enum(['categorical', 'sequential', 'diverging']).optional(),
};
const chart = <N extends string, S extends z.ZodRawShape>(name: N, shape: S) =>
  def(name, { ...chartCommon, data: DynRowsSchema, ...shape });

const StatTile = def('StatTile', {
  label: z.string(),
  value: z.union([z.string(), z.number(), BindingSchema]),
  delta: z.union([z.string(), z.number()]).optional(),
  deltaTone: ToneSchema.optional(),
  sparkline: z.array(z.number()).max(MAX_CHART_ROWS).optional(),
});
const StatGroup = def('StatGroup', { tiles: z.array(Ref).min(1).max(4) });
const Sparkline = def('Sparkline', {
  title: chartCommon.title,
  summary: chartCommon.summary,
  unit: chartCommon.unit,
  values: z.array(z.number()).min(1).max(MAX_CHART_ROWS),
});
const LineChart = chart('LineChart', { x: key, series: seriesList, curve: z.enum(['linear', 'smooth']).optional() });
const AreaChart = chart('AreaChart', { x: key, series: seriesList, stacked: z.boolean().optional() });
const BarChart = chart('BarChart', {
  x: key,
  series: seriesList,
  orientation: z.enum(['vertical', 'horizontal']).optional(),
  stacked: z.boolean().optional(),
  grouped: z.boolean().optional(),
});
const PieChart = chart('PieChart', {
  label: key,
  value: key,
  donut: z.boolean().optional(),
  centerText: z.string().optional(),
});
const ProgressRing = def('ProgressRing', {
  title: chartCommon.title,
  summary: chartCommon.summary,
  value: z.union([z.number().min(0).max(100), BindingSchema]),
  label: z.string(),
});
const ScatterChart = chart('ScatterChart', { x: key, y: key, size: key.optional(), group: key.optional() });
const CalendarHeatmap = chart('CalendarHeatmap', {
  date: key,
  value: key,
  range: z.enum(['week', 'month', 'year']),
});
const TimelineChart = def('TimelineChart', {
  title: chartCommon.title,
  summary: chartCommon.summary,
  height: chartCommon.height,
  palette: chartCommon.palette,
  items: z
    .array(
      z
        .object({ label: z.string(), start: z.string(), end: z.string(), group: z.string().optional() })
        .strict(),
    )
    .max(MAX_CHART_ROWS, `too many items: at most ${MAX_CHART_ROWS} allowed (GUI-6)`),
});
const Histogram = chart('Histogram', { value: key, bins: z.number().int().min(5).max(30).optional() });
const ComboChart = chart('ComboChart', { x: key, bars: seriesList, lines: seriesList });
const VegaChart = def('VegaChart', {
  title: chartCommon.title,
  summary: chartCommon.summary,
  height: chartCommon.height,
  /** Vega-Lite JSON. PC only; mobile shows `summary`. */
  spec: z.record(z.string(), z.unknown()),
});

// ---- 9. Tarry components ----------------------------------------------------
const id = z.string().min(1);
const TodoCard = def('TodoCard', { todoId: id });
const TodoList = def('TodoList', {
  categoryId: id.optional(),
  filter: z.enum(['today', 'overdue', 'week', 'all']).optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
const TodoQuickAdd = def('TodoQuickAdd', { title: z.string().optional(), categoryId: id.optional(), dueAt: Iso8601Schema.optional() });
const BookmarkCard = def('BookmarkCard', { bookmarkId: id });
const BookmarkList = def('BookmarkList', {
  categoryId: id.optional(),
  unreadOnly: z.boolean().optional(),
  limit: z.number().int().min(1).max(50).optional(),
});
const LinkPreview = def('LinkPreview', { url: HttpsUrlSchema });
const EventCard = def('EventCard', { eventId: id });
const AgendaView = def('AgendaView', { date: IsoDateSchema, days: z.number().int().min(1).max(7).optional() });
const MiniCalendar = def('MiniCalendar', { month: MonthSchema, highlights: z.array(IsoDateSchema).optional() });
const FreeSlotPicker = def('FreeSlotPicker', {
  slots: z.array(z.object({ start: Iso8601Schema, end: Iso8601Schema }).strict()).min(1).max(50),
  bind: BindPathSchema,
});
const ConflictNotice = def('ConflictNotice', { eventIds: z.array(id).min(2) });
const ReminderEditor = def('ReminderEditor', { targetType: z.enum(['todo', 'event']), targetId: id });
const FileCard = def('FileCard', { transferId: id });
const MemoryCard = def('MemoryCard', { pagePath: z.string().min(1), excerpt: z.string() });
const EngineEnum = z.enum(['claude-code', 'codex', 'ollama']);
const HandoffCard = def('HandoffCard', {
  fromEngine: EngineEnum,
  toEngine: EngineEnum,
  summary: z.string(),
  nextSteps: z.array(z.string()),
});
const EngineStatus = def('EngineStatus', {});
const ToolCallSummary = def('ToolCallSummary', {
  calls: z
    .array(
      z
        .object({ name: z.string(), status: z.enum(['pending', 'running', 'done', 'error']), detail: z.string().optional() })
        .strict(),
    )
    .min(1),
});
const DiffView = def('DiffView', { filename: z.string(), diff: z.string() });
const ConfirmAction = def('ConfirmAction', {
  title: z.string(),
  description: z.string(),
  risk: z.enum(['low', 'medium', 'high']),
  confirm: z.string(),
  cancel: z.string(),
});

/** Carriers offered for the phone-verification field of IdentityRequest. */
export const GOV_CARRIERS = ['SKT', 'KT', 'LG U+', '알뜰폰 SKT', '알뜰폰 KT', '알뜰폰 LG U+'] as const;

// Secure cards: values are sealed by the app and sent via `secure.submit`; deliberately no `bind`.
const IdentityRequest = def('IdentityRequest', {
  title: z.string(),
  site: z.string(),
  document: z.string(),
  methods: z.array(z.object({ id: z.string(), label: z.string() }).strict()).min(1).max(12),
  recommended: z.string().optional(),
  fields: z
    .array(z.enum(['name', 'birthdate', 'phone', 'carrier']))
    .min(1)
    .max(4)
    .refine((f) => new Set(f).size === f.length, 'fields must not repeat'),
});
const CaptchaRequest = def('CaptchaRequest', {
  title: z.string(),
  image: z.string().max(280_000).startsWith('data:image/png;base64,'),
});
const DailyBriefing = def('DailyBriefing', { date: IsoDateSchema });

/** Component name -> zod schema. */
export const componentSchemas = {
  Column, Row, Grid, Card, Section, Divider, Tabs, Carousel, ScrollArea,
  Text, Heading, Markdown, Code, CodeBlock, Image, Avatar, AvatarGroup, Badge, Chip, Icon, Link,
  Timestamp, Quote, Citation, KeyValue, EmptyState, Kbd,
  Banner, ProgressBar, Spinner, Skeleton, StatusDot, Timer, Stepper, InfoTip,
  Button, ButtonGroup, IconButton, SegmentedControl, TextInput, TextArea, NumberInput, Checkbox,
  CheckboxList, Switch, RadioList, Select, MultiSelect, Slider, DateInput, TimeInput, DateTimeInput,
  DateRangeInput, FileInput, Form,
  List, Table, TreeList, Pagination,
  StatTile, StatGroup, Sparkline, LineChart, AreaChart, BarChart, PieChart, ProgressRing, ScatterChart,
  CalendarHeatmap, TimelineChart, Histogram, ComboChart, VegaChart,
  TodoCard, TodoList, TodoQuickAdd, BookmarkCard, BookmarkList, LinkPreview, EventCard, AgendaView,
  MiniCalendar, FreeSlotPicker, ConflictNotice, ReminderEditor, FileCard, MemoryCard, HandoffCard,
  EngineStatus, ToolCallSummary, DiffView, ConfirmAction, IdentityRequest, CaptchaRequest, DailyBriefing,
} as const;

export type ComponentName = keyof typeof componentSchemas;
export const COMPONENT_NAMES = Object.keys(componentSchemas) as ComponentName[];
export type ComponentOf<N extends ComponentName> = z.infer<(typeof componentSchemas)[N]>;
/** Any catalog component (discriminated by `component`). */
export type TarryComponent = { [N in ComponentName]: ComponentOf<N> }[ComponentName];

export function isComponentName(name: unknown): name is ComponentName {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(componentSchemas, name);
}

/** Chart components: title + summary required (GUI-6). */
export const CHART_COMPONENTS = [
  'Sparkline', 'LineChart', 'AreaChart', 'BarChart', 'PieChart', 'ProgressRing', 'ScatterChart',
  'CalendarHeatmap', 'TimelineChart', 'Histogram', 'ComboChart', 'VegaChart',
] as const satisfies readonly ComponentName[];

/** Components that render `summary` as text on platforms that cannot draw them (GUI-11). */
export const MOBILE_UNSUPPORTED = ['VegaChart', 'Kbd'] as const satisfies readonly ComponentName[];

const isRealGovDate = (v: string): boolean => {
  const y = Number(v.slice(0, 4));
  const m = Number(v.slice(4, 6));
  const d = Number(v.slice(6, 8));
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (y < 1900 || dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return false;
  return dt.getTime() <= Date.now();
};

/**
 * The one validator of what a user types into IdentityRequest / CaptchaRequest (PC and phone).
 * Returns the normalized value to seal, or null when the value is not valid.
 */
export function cleanGovField(field: 'name' | 'birthdate' | 'phone' | 'carrier' | 'captcha', raw: string): string | null {
  const v = raw.trim();
  switch (field) {
    case 'name':
      return v.length >= 1 && v.length <= 40 ? v : null;
    case 'birthdate': {
      const digits = v.replace(/\D/g, '');
      return /^\d{8}$/.test(digits) && isRealGovDate(digits) ? digits : null;
    }
    case 'phone': {
      const digits = v.replace(/\D/g, '');
      return /^01[016789]\d{8}$/.test(digits) ? digits : null; // same prefixes the runtime's phone formats accept
    }
    case 'carrier':
      return (GOV_CARRIERS as readonly string[]).includes(v) ? v : null;
    case 'captcha':
      return v.length >= 1 && v.length <= 20 ? v : null;
  }
}
