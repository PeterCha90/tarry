import type { ComponentName, ComponentOf } from '@tarry/a2ui';
import type { ReactNode } from 'react';
import * as charts from './charts/recharts.js';
import * as special from './charts/special.js';
import { VegaChart } from './charts/VegaChart.js';
import * as content from './components/content.js';
import * as feedback from './components/feedback.js';
import * as inputs from './components/inputs.js';
import * as layout from './components/layout.js';
import * as lists from './components/lists.js';
import * as tarry from './components/tarry.js';

type Renderer<N extends ComponentName> = (props: { c: ComponentOf<N> }) => ReactNode;

/**
 * One renderer per catalog component. The mapped type makes this exhaustive: adding a component to
 * `@tarry/a2ui` without a renderer here is a compile error.
 */
export const renderers: { [N in ComponentName]: Renderer<N> } = {
  // layout
  Column: layout.Column,
  Row: layout.Row,
  Grid: layout.Grid,
  Card: layout.Card,
  Section: layout.Section,
  Divider: layout.Divider,
  Tabs: layout.Tabs,
  Carousel: layout.Carousel,
  ScrollArea: layout.ScrollArea,
  // content
  Text: content.Text,
  Heading: content.Heading,
  Markdown: content.Markdown_,
  Code: content.Code,
  CodeBlock: content.CodeBlock,
  Image: content.Image,
  Avatar: content.Avatar,
  AvatarGroup: content.AvatarGroup,
  Badge: content.Badge,
  Chip: content.Chip,
  Icon: content.Icon,
  Link: content.Link,
  Timestamp: content.Timestamp,
  Quote: content.Quote,
  Citation: content.Citation,
  KeyValue: content.KeyValue,
  EmptyState: content.EmptyState,
  Kbd: content.Kbd,
  // status & feedback
  Banner: feedback.Banner,
  ProgressBar: feedback.ProgressBar,
  Spinner: feedback.Spinner,
  Skeleton: feedback.Skeleton,
  StatusDot: feedback.StatusDot,
  Timer: feedback.Timer,
  Stepper: feedback.Stepper,
  InfoTip: feedback.InfoTip,
  // inputs & actions
  Button: inputs.Button,
  ButtonGroup: inputs.ButtonGroup,
  IconButton: inputs.IconButton,
  SegmentedControl: inputs.SegmentedControl,
  TextInput: inputs.TextInput,
  TextArea: inputs.TextArea,
  NumberInput: inputs.NumberInput,
  Checkbox: inputs.Checkbox,
  CheckboxList: inputs.CheckboxList,
  Switch: inputs.Switch,
  RadioList: inputs.RadioList,
  Select: inputs.Select,
  MultiSelect: inputs.MultiSelect,
  Slider: inputs.Slider,
  DateInput: inputs.DateInput,
  TimeInput: inputs.TimeInput,
  DateTimeInput: inputs.DateTimeInput,
  DateRangeInput: inputs.DateRangeInput,
  FileInput: inputs.FileInput,
  Form: inputs.Form,
  // lists & tables
  List: lists.List,
  Table: lists.Table,
  TreeList: lists.TreeList,
  Pagination: lists.Pagination,
  // charts
  StatTile: special.StatTile,
  StatGroup: special.StatGroup,
  Sparkline: charts.Sparkline,
  LineChart: charts.LineChart,
  AreaChart: charts.AreaChart,
  BarChart: charts.BarChart,
  PieChart: charts.PieChart,
  ProgressRing: special.ProgressRing,
  ScatterChart: charts.ScatterChart,
  CalendarHeatmap: special.CalendarHeatmap,
  TimelineChart: special.TimelineChart,
  Histogram: charts.Histogram,
  ComboChart: charts.ComboChart,
  VegaChart,
  // tarry
  TodoCard: tarry.TodoCard,
  TodoList: tarry.TodoList,
  TodoQuickAdd: tarry.TodoQuickAdd,
  BookmarkCard: tarry.BookmarkCard,
  BookmarkList: tarry.BookmarkList,
  LinkPreview: tarry.LinkPreview,
  EventCard: tarry.EventCard,
  AgendaView: tarry.AgendaView,
  MiniCalendar: tarry.MiniCalendar,
  FreeSlotPicker: tarry.FreeSlotPicker,
  ConflictNotice: tarry.ConflictNotice,
  ReminderEditor: tarry.ReminderEditor,
  FileCard: tarry.FileCard,
  MemoryCard: tarry.MemoryCard,
  HandoffCard: tarry.HandoffCard,
  EngineStatus: tarry.EngineStatus,
  ToolCallSummary: tarry.ToolCallSummary,
  DiffView: tarry.DiffView,
  ConfirmAction: tarry.ConfirmAction,
  IdentityRequest: tarry.IdentityRequest,
  CaptchaRequest: tarry.CaptchaRequest,
  DailyBriefing: tarry.DailyBriefing,
};
