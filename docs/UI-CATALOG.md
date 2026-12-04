# Tarry A2UI 컴포넌트 카탈로그

> Agent가 채팅 안에 그릴 수 있는 UI 부품 목록. Agent는 코드를 만들지 않고, 이 카탈로그에 있는 컴포넌트 이름과 속성만 JSON으로 보낸다. 앱은 그 JSON을 받아 미리 만들어 둔 컴포넌트로 그린다.

| 항목 | 내용 |
|---|---|
| 문서 버전 | v0.1 (초안) |
| 작성일 | 2026-12-05 |
| 카탈로그 ID | `https://tarry.app/catalogs/tarry/v1/catalog.json` (가칭) |
| A2UI 버전 | v0.9.1 (현재 안정판). v1.0은 RC 단계라 정식 출시 후 이전 |
| PC 디자인 시스템 | [Astryx](https://astryx.atmeta.com/) (Meta, MIT, Beta) |
| 관련 문서 | [`PRD.md`](../PRD.md) 5.8절 |

---

## 1. 원칙

1. **카탈로그 하나, 렌더러 둘.** 컴포넌트 이름과 속성 스키마는 하나로 정의하고, PC(React + Astryx)와 모바일(React Native)이 각각 구현한다. 같은 JSON이 두 곳에서 같은 뜻으로 그려져야 한다.
2. **Agent는 의미만, 모양은 앱이.** Agent는 색, 크기, CSS를 지정하지 않는다. `tone: "danger"`처럼 의미만 보내고, 실제 색은 테마 토큰이 정한다.
3. **차트는 데이터 + 간단한 형식.** Agent는 Vega-Lite 같은 복잡한 명세 대신 `series`, `x`, `y` 수준의 간단한 속성만 보낸다. 작은 로컬 모델(Ollama)도 틀리지 않고 그릴 수 있게 하기 위해서다.
4. **모든 차트에 텍스트 요약 필수.** `title`과 `summary`가 없으면 거부한다. 화면이 좁거나 스크린리더를 쓸 때 대신 보여준다.
5. **위험한 동작은 확인 카드를 거친다.** 삭제, PC 명령 실행, 외부 전송은 반드시 `ConfirmAction`으로 사용자 승인을 받는다.
6. **검증 실패는 Agent에게 돌려준다.** 스키마에 맞지 않는 JSON은 그리지 않고, 오류 내용을 Agent에게 보내 다시 만들게 한다 (최대 2회, 이후 텍스트로 대체).

---

## 2. 표기

| 표기 | 뜻 |
|---|---|
| **Astryx** | PC 렌더러가 감싸서 쓰는 Astryx 컴포넌트 |
| **📱** | 모바일 지원. ✅ 네이티브 구현 · 🔸 축소 구현 · ❌ 미지원(텍스트 대체) |
| `Dyn` | A2UI 동적 값. 고정값 또는 데이터 모델 경로 바인딩 가능 |
| `ref` | 다른 컴포넌트 ID (자식 지정) |

---

## 3. 레이아웃

| 컴포넌트 | 주요 속성 | Astryx | 📱 |
|---|---|---|---|
| `Column` | `children: ref[]`, `gap: sm\|md\|lg`, `align` | Stack | ✅ |
| `Row` | `children: ref[]`, `gap`, `align`, `wrap: bool` | Stack | ✅ |
| `Grid` | `children: ref[]`, `columns: 1-4` (모바일은 최대 2) | Grid | 🔸 |
| `Card` | `child: ref`, `title?`, `subtitle?`, `tone?` | Card | ✅ |
| `Section` | `title`, `children: ref[]`, `collapsible?: bool` | Section, Collapsible | ✅ |
| `Divider` | `label?` | Divider | ✅ |
| `Tabs` | `tabs: {label, child: ref}[]` | Tab List | ✅ |
| `Carousel` | `children: ref[]` | Carousel | ✅ |
| `ScrollArea` | `child: ref`, `maxHeight: sm\|md\|lg` | Scrollable Area | ✅ |

---

## 4. 콘텐츠

| 컴포넌트 | 주요 속성 | Astryx | 📱 |
|---|---|---|---|
| `Text` | `text: Dyn`, `variant: body\|caption\|label`, `tone?` | Text | ✅ |
| `Heading` | `text: Dyn`, `level: 1-4` | Heading | ✅ |
| `Markdown` | `content: Dyn` | Markdown | ✅ |
| `Code` | `code: Dyn` (인라인) | Code | ✅ |
| `CodeBlock` | `code: Dyn`, `language?`, `filename?` | Code Block | ✅ |
| `Image` | `src`, `alt` (필수), `aspect?: 1:1\|4:3\|16:9` | Thumbnail, Aspect Ratio | ✅ |
| `Avatar` | `src?`, `name` | Avatar | ✅ |
| `AvatarGroup` | `people: {name, src?}[]`, `max?` | Avatar Group | ✅ |
| `Badge` | `text`, `tone: neutral\|info\|success\|warning\|danger` | Badge | ✅ |
| `Chip` | `text`, `icon?`, `removable?` | Token | ✅ |
| `Icon` | `name` (허용 목록 안에서만) | Icon | ✅ |
| `Link` | `text`, `url` | Link | ✅ |
| `Timestamp` | `value: ISO8601`, `format: relative\|date\|datetime` | Timestamp | ✅ |
| `Quote` | `text`, `source?` | Blockquote | ✅ |
| `Citation` | `title`, `url`, `snippet?` | Citation | ✅ |
| `KeyValue` | `items: {label, value: Dyn}[]` | Metadata List | ✅ |
| `EmptyState` | `title`, `description?`, `action?: ref` | Empty State | ✅ |
| `Kbd` | `keys: string[]` | Kbd | ❌ |

---

## 5. 상태 & 피드백

| 컴포넌트 | 주요 속성 | Astryx | 📱 |
|---|---|---|---|
| `Banner` | `tone`, `title`, `body?`, `action?: ref` | Banner | ✅ |
| `ProgressBar` | `value: 0-100 \| Dyn`, `label?` | Progress Bar | ✅ |
| `Spinner` | `label?` | Spinner | ✅ |
| `Skeleton` | `lines: 1-6` | Skeleton | ✅ |
| `StatusDot` | `status: online\|offline\|busy\|error`, `label` | Status Dot | ✅ |
| `Timer` | `until: ISO8601` 또는 `since: ISO8601` | Timer | ✅ |
| `Stepper` | `steps: {label, state: done\|current\|todo}[]` | Stepper | ✅ |
| `InfoTip` | `text` | Info Tip | 🔸 (탭하면 시트) |

---

## 6. 입력 & 액션

사용자 입력은 surface의 데이터 모델에 바인딩되고, 버튼의 `action`이 실행될 때 함께 Agent에게 전달된다.

| 컴포넌트 | 주요 속성 | Astryx | 📱 |
|---|---|---|---|
| `Button` | `label`, `action`, `variant: primary\|secondary\|ghost\|danger` | Button | ✅ |
| `ButtonGroup` | `children: ref[]` | Button Group | ✅ |
| `IconButton` | `icon`, `label` (접근성용 필수), `action` | Icon Button | ✅ |
| `SegmentedControl` | `options: {label, value}[]`, `bind` | Segmented Control | ✅ |
| `TextInput` | `label`, `bind`, `placeholder?`, `required?` | Text Input, Field | ✅ |
| `TextArea` | `label`, `bind`, `rows?` | Text Area | ✅ |
| `NumberInput` | `label`, `bind`, `min?`, `max?`, `step?` | Number Input | ✅ |
| `Checkbox` | `label`, `bind` | Checkbox Input | ✅ |
| `CheckboxList` | `options`, `bind` | Checkbox List | ✅ |
| `Switch` | `label`, `bind` | Switch | ✅ |
| `RadioList` | `options`, `bind` | Radio List | ✅ |
| `Select` | `label`, `options`, `bind` | Selector | ✅ |
| `MultiSelect` | `label`, `options`, `bind` | Multi Selector | ✅ |
| `Slider` | `label`, `bind`, `min`, `max`, `step?` | Slider | ✅ |
| `DateInput` | `label`, `bind` | Date Input | ✅ |
| `TimeInput` | `label`, `bind` | Time Input | ✅ |
| `DateTimeInput` | `label`, `bind` | Date Time Input | ✅ |
| `DateRangeInput` | `label`, `bind` | Date Range Input | ✅ |
| `FileInput` | `label`, `accept?`, `bind` (파일 릴레이로 전달) | File Input | ✅ |
| `Form` | `children: ref[]`, `submit: ref` (Button) | Form Layout | ✅ |

---

## 7. 목록 & 표

| 컴포넌트 | 주요 속성 | Astryx | 📱 |
|---|---|---|---|
| `List` | `items: Dyn`, `template: ref` (항목별 반복) | List | ✅ |
| `Table` | `columns: {key, label, align?, format?}[]`, `rows: Dyn`, `maxRows?` | Table | 🔸 (가로 스크롤) |
| `TreeList` | `nodes: {label, children?}[]` | Tree List | 🔸 |
| `Pagination` | `page: Dyn`, `total` | Pagination | ✅ |

`Table`의 `format`: `text`, `number`, `percent`, `currency`, `date`, `badge`, `bar`(셀 안 막대).

---

## 8. 📊 차트 & 그래프

Agent가 간단한 차트를 직접 그릴 수 있게 하는 핵심 영역. 모든 차트에 공통 속성이 있다.

**공통 속성**

| 속성 | 필수 | 설명 |
|---|---|---|
| `title` | ✅ | 차트 제목 |
| `summary` | ✅ | 한두 문장 텍스트 요약 (스크린리더, 좁은 화면 대체용) |
| `data` | ✅ | 행 배열 또는 데이터 모델 바인딩 (`Dyn`). **최대 500행** |
| `unit?` | | 값 단위 (`원`, `%`, `시간`) |
| `height?` | | `sm`(120) · `md`(220, 기본) · `lg`(320) |
| `palette?` | | `categorical`(기본) · `sequential` · `diverging` |

색은 Agent가 정하지 않는다. Astryx 데이터 색 토큰(범주형 10색, 순차형 9계열 × 5단계)에서 렌더러가 순서대로 배정한다.

| 컴포넌트 | 고유 속성 | 언제 쓰나 | 📱 |
|---|---|---|---|
| `StatTile` | `label`, `value`, `delta?`, `deltaTone?`, `sparkline?: number[]` | 숫자 하나 강조 (이번 주 완료 Todo 12개) | ✅ |
| `StatGroup` | `tiles: ref[]` (최대 4) | KPI 여러 개 나란히 | ✅ (2열) |
| `Sparkline` | `values: number[]` | 문장 옆 작은 추세선 | ✅ |
| `LineChart` | `x`, `series: {key, label}[]`, `curve?: linear\|smooth` | 시간에 따른 변화 | ✅ |
| `AreaChart` | `x`, `series`, `stacked?: bool` | 누적 추세 | ✅ |
| `BarChart` | `x`, `series`, `orientation?: vertical\|horizontal`, `stacked?`, `grouped?` | 항목 비교 (카테고리별 Todo 수) | ✅ |
| `PieChart` | `label`, `value`, `donut?: bool`, `centerText?` | 비율 (최대 6조각, 나머지는 "기타") | ✅ |
| `ProgressRing` | `value: 0-100`, `label` | 목표 달성률 | ✅ |
| `ScatterChart` | `x`, `y`, `size?`, `group?` | 두 값의 관계 | 🔸 |
| `CalendarHeatmap` | `date`, `value`, `range: week\|month\|year` | 날짜별 활동량 (GitHub 잔디 형태) | ✅ |
| `TimelineChart` | `items: {label, start, end, group?}[]` | 일정, 작업 기간 (간트 형태) | 🔸 |
| `Histogram` | `value`, `bins?: 5-30` | 분포 | ✅ |
| `ComboChart` | `x`, `bars: series[]`, `lines: series[]` | 막대 + 선 혼합 | 🔸 |
| `VegaChart` | `spec` (Vega-Lite JSON) | 위 차트로 안 되는 고급 시각화. **PC 전용** | ❌ (요약 텍스트) |

**예시: 카테고리별 미완료 Todo**

```json
{
  "id": "todo_by_cat",
  "component": "BarChart",
  "title": "카테고리별 남은 할 일",
  "summary": "업무가 7개로 가장 많고, 개인 3개, 공부 2개가 남았어요.",
  "x": "category",
  "series": [{ "key": "count", "label": "남은 개수" }],
  "data": [
    { "category": "업무", "count": 7 },
    { "category": "개인", "count": 3 },
    { "category": "공부", "count": 2 }
  ],
  "unit": "개"
}
```

**렌더러**

| 플랫폼 | 라이브러리 | 비고 |
|---|---|---|
| PC | **Recharts** (기본 차트 13종) + **Vega-Lite** (`VegaChart`만, 필요할 때 불러옴) | 결정됨. Astryx 문서가 두 라이브러리에 데이터 색 토큰 적용법을 안내함. `VegaChart`는 A2UI 공식 `vegachart` 카탈로그 재사용 가능 |
| 모바일 | React Native 네이티브 차트 라이브러리 (Skia 기반 등) | 미정. WebView 없이 그려야 채팅 스크롤이 부드러움. 구현 단계에서 선정 |

---

## 9. 🐶 Tarry 전용 컴포넌트

앱의 실제 데이터(Supabase)와 연결된 컴포넌트. Agent는 ID만 넘기고, 내용은 앱이 최신 데이터로 채운다. 그래서 채팅 속 카드도 항상 최신 상태다.

| 컴포넌트 | 주요 속성 | 하는 일 | 📱 |
|---|---|---|---|
| `TodoCard` | `todoId` | Todo 하나. 완료 체크, 마감일 수정 가능 | ✅ |
| `TodoList` | `categoryId?`, `filter?: today\|overdue\|week\|all`, `limit?` | 조건에 맞는 Todo 목록 | ✅ |
| `TodoQuickAdd` | `title?`, `categoryId?`, `dueAt?` (미리 채움) | Agent가 제안한 Todo를 사용자가 확인 후 추가 | ✅ |
| `BookmarkCard` | `bookmarkId` | 썸네일, 제목, 카테고리, 읽음 표시 | ✅ |
| `BookmarkList` | `categoryId?`, `unreadOnly?`, `limit?` | 북마크 묶음 | ✅ |
| `LinkPreview` | `url` | 저장 전 링크 미리보기 | ✅ |
| `EventCard` | `eventId` | 일정 하나. 시간, 장소, 알림 설정 | ✅ |
| `AgendaView` | `date`, `days?: 1-7` | 하루, 며칠 치 일정 타임라인 | ✅ |
| `MiniCalendar` | `month`, `highlights?: date[]` | 월 달력, 일정 있는 날 표시 | ✅ |
| `FreeSlotPicker` | `slots: {start, end}[]`, `bind` | 빈 시간 중 하나 고르기 → 일정 생성 | ✅ |
| `ConflictNotice` | `eventIds: string[]` | 겹치는 일정 경고 | ✅ |
| `ReminderEditor` | `targetType: todo\|event`, `targetId` | 알림 추가, 삭제, 간격 직접 입력 (기본 2시간 전, 최대 5개) | ✅ |
| `FileCard` | `transferId` | 공유 파일. 기기별 수신 여부, 만료까지 남은 시간 | ✅ |
| `MemoryCard` | `pagePath`, `excerpt` | "이걸 기억했어요" 표시 + 수정, 잊기 버튼 | ✅ |
| `HandoffCard` | `fromEngine`, `toEngine`, `summary`, `nextSteps[]` | 엔진 전환 시 인수인계 내용 | ✅ |
| `EngineStatus` | 없음 | Core PC 온라인 여부, 사용 가능 엔진 | ✅ |
| `ToolCallSummary` | `calls: {name, status, detail?}[]` | Agent가 PC에서 실행한 작업 목록 | ✅ (접힘) |
| `DiffView` | `filename`, `diff` | 코드 변경 내용 | 🔸 |
| `ConfirmAction` | `title`, `description`, `risk: low\|medium\|high`, `confirm`, `cancel` | **위험한 동작 승인 카드.** 승인 전에는 아무것도 실행 안 됨 | ✅ |
| `DailyBriefing` | `date` | 오늘 일정 + 마감 Todo + 안 읽은 북마크 요약 | ✅ |

---

## 10. 액션

버튼 등에서 발생한 이벤트는 A2UI 액션으로 Agent에게 돌아간다. Agent를 거치지 않고 앱이 바로 처리하는 **로컬 액션**도 둔다 (빠르고, Core PC가 꺼져 있어도 동작).

| 액션 | 처리 위치 | 설명 |
|---|---|---|
| `agent.send` | Agent | 입력값과 함께 Agent에게 다음 턴 요청 |
| `todo.toggle` | 앱 (로컬) | Todo 완료 토글 |
| `todo.create` | 앱 (로컬) | `TodoQuickAdd` 내용으로 생성 |
| `event.create` / `event.update` | 앱 (로컬) | Google Calendar 반영 |
| `bookmark.markRead` | 앱 (로컬) | 읽음 처리 |
| `memory.forget` | Core PC | ai-memory에서 해당 기억 삭제 |
| `open.url` | 앱 (로컬) | 외부 브라우저로 열기 |
| `open.screen` | 앱 (로컬) | Todo, Calendar 등 앱 화면으로 이동 |
| `confirm.approve` / `confirm.reject` | Agent | `ConfirmAction` 결과 전달 |

---

## 11. 하지 않는 것

- Agent가 임의 HTML, CSS, JavaScript를 보내 실행하는 것 (A2UI 원칙상 불가)
- 카탈로그에 없는 컴포넌트 사용 (검증 단계에서 거부)
- Agent가 색상값, 픽셀 크기 지정
- 외부 이미지 무제한 로드 (`Image.src`는 https만, 크기 제한)
