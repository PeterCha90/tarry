import { registerComponents, type Registry } from '../registry.js';
import { AreaChart, BarChart, ComboChart, Histogram, LineChart, ScatterChart } from '../charts/cartesian.js';
import { CalendarHeatmap, PieChart, ProgressRing, Sparkline, StatGroup, StatTile, TimelineChart, VegaChart } from '../charts/other.js';
import { Avatar, AvatarGroup, Badge, Chip, Citation, Code, CodeBlock, EmptyState, Heading, Icon, Image, Kbd, KeyValue, Link, Markdown, Quote, TextNode, Timestamp } from './content.js';
import { Banner, InfoTip, ProgressBar, Skeleton, Spinner, StatusDot, Stepper, Timer } from './feedback.js';
import {
  Button,
  ButtonGroup,
  Checkbox,
  CheckboxList,
  DateInput,
  DateRangeInput,
  DateTimeInput,
  FileInput,
  Form,
  IconButton,
  MultiSelect,
  NumberInput,
  RadioList,
  SegmentedControl,
  Select,
  Slider,
  Switch,
  TextArea,
  TextInput,
  TimeInput,
} from './inputs.js';
import { Card, Carousel, Column, Divider, Grid, Row, ScrollArea, Section, Tabs } from './layout.js';
import { List, Pagination, Table, TreeList } from './lists.js';
import { CaptchaRequest, ConfirmAction, DiffView, EngineStatus, HandoffCard, IdentityRequest, MemoryCard, ToolCallSummary } from './tarry-agent.js';
import {
  AgendaView,
  BookmarkCard,
  BookmarkList,
  ConflictNotice,
  DailyBriefing,
  EventCard,
  FileCard,
  FreeSlotPicker,
  LinkPreview,
  MiniCalendar,
  ReminderEditor,
  TodoCard,
  TodoList,
  TodoQuickAdd,
} from './tarry-data.js';

/** Every catalog component has an implementation; the type enforces it. */
const all: Registry = {
  Column, Row, Grid, Card, Section, Divider, Tabs, Carousel, ScrollArea,
  Text: TextNode, Heading, Markdown, Code, CodeBlock, Image, Avatar, AvatarGroup, Badge, Chip, Icon, Link,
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
};

registerComponents(all);

export { all as nativeComponents };
