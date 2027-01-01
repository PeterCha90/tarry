<p align="center">
  <img src="https://img.shields.io/badge/personal-assistant-blueviolet?style=for-the-badge" alt="Personal Assistant" />
  <img src="https://img.shields.io/badge/version-0.1.22-blue?style=for-the-badge" alt="Version" />
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-brightgreen?style=for-the-badge" alt="Platform" />
  <img src="https://img.shields.io/badge/license-MIT-green?style=for-the-badge" alt="License" />
</p>

<p align="center">
  <img src="readme/tarry.webp" alt="Tarry, a goldendoodle" width="120" />
</p>

<h1 align="center">🐶 Tarry</h1>
<h3 align="center">태리, 할 일, 일정, 메모, 파일을 한곳에</h3>

- 로그인만 하면 할 일, 일정, 메모, 파일, 북마크를 폰과 PC에서 같이 써요.
- AI는 원하면 켜는 기능이에요. PC 앱에서 켜면 내 PC에 설치된 AI(Claude Code, Codex, Ollama)와 채팅할 수 있어요.

<p align="center">
  <a href="https://apps.apple.com/app/id6846407416"><img src="https://tools.applemediaservices.com/api/badges/download-on-the-app-store/black/ko-kr?size=250x83" alt="App Store에서 다운로드" height="40" align="middle" /></a>
  <a href="https://play.google.com/store/apps/details?id=app.tarry.mobile"><img src="https://play.google.com/intl/en_us/badges/static/images/badges/ko_badge_web_generic.png" alt="Google Play에서 다운로드" height="60" align="middle" /></a>
</p>

<p align="center">
  <b><a href="https://tarry.here">macOS, Windows용 PC 앱: tarry.here</a></b>
</p>

<p align="center">
  <a href="https://www.producthunt.com/products/tarry?embed=true&utm_source=badge-featured&utm_medium=badge&utm_campaign=badge-tarry-2"><img src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1372290&theme=light" alt="Tarry - A personal assistant that runs the AI on your own PC | Product Hunt" width="250" height="54" /></a>
</p>

---

<p align="center">
  <img src="readme/overview-ko.png" alt="폰의 태리: 강아지를 고르고, AI를 켠 채팅에서 부탁하면 Todo, Calendar, Bookmark 탭에 결과가 들어가요" />
</p>

<p align="center">
  <img src="readme/pc-todo-ko.png" alt="PC의 태리: 마감, 알림, 카테고리가 붙은 Todo 탭" width="820" />
</p>

---

**[🇺🇸 English](../README.md)**

---

## 기능

**(AI)** 표시가 있는 기능은 AI를 켰을 때만 보여요.

| 기능               | 설명                                                                  |
| ------------------ | --------------------------------------------------------------------- |
| `💬 채팅`          | **(AI)** Core PC, 다른 PC, 폰이 대화 기록 하나를 같이 써요                       |
| `🤖 AI 엔진`       | **(AI)** Core PC에 설치된 Claude Code, Codex, Ollama로 일해요. 엔진마다 모델과 생각 깊이를 골라요 |
| `✍️ Todo`          | 카테고리 탭, 마감, 알림, 끌어서 순서 바꾸기                             |
| `🔖 Bookmark`      | 저장한 링크에 제목과 그림이 붙어요. AI를 켜면 채팅에 넣은 링크를 카테고리에도 정리해요 |
| `🗓️ Calendar`      | Google 캘린더와 양방향 동기화. 공유 캘린더와 업무 캘린더도 돼요          |
| `✉️ Gmail`         | **(AI)** 메일을 찾아 읽고 초안을 써요. 보내기는 내가 카드에서 승인할 때만 해요    |
| `📝 메모`          | 사진을 넣을 수 있는 메모장. AI를 켜면 태리가 읽고 고칠 수 있어요         |
| `🔔 알림`          | 할 일 마감 전, 일정 시작 전에 푸시 알림                                  |
| `📁 파일`          | 지울 때까지 서버에 보관해요. 계정마다 1GB, 파일 하나는 100MB까지         |
| `🧠 기억`          | **(AI)** 대화에서 알게 된 것을 Core PC에만 저장하고 지도로 보여 줘요              |
| `🎨 생성형 UI`     | **(AI)** 태리가 채팅 안에 카드, 폼, 간단한 차트를 그려요 (AG-UI + A2UI)           |
| `💸 사용량`        | **(AI)** 엔진별 토큰과 예상 비용을 설정에서 봐요                                  |
| `🐶 프로필`        | 그림 강아지 10마리 중에 고르거나, 내 사진과 이름을 써요                  |

AI 없이는 로그인만 하면 돼요. **Core PC**는 AI를 켠 PC 한 대예요. 그 PC가 AI 엔진을 돌리고 기억을 보관해요. 다른 기기는 같은 계정으로 로그인해서 그 PC에 요청을 보내요. Core PC가 꺼져 있으면 AI 요청은 쌓였다가 켜지면 처리되고, 할 일, 북마크, 캘린더, 메모, 파일은 그대로 쓸 수 있어요.

파일은 암호화하지만 키가 계정 정보와 함께 서버에 있어서, 운영자도 못 보는 종단 간 암호화는 아니에요.

Gmail은 Google이 앱 검증을 마칠 때까지 테스트 계정만 연결할 수 있어요.

---

## 설치

PC 앱은 **[tarry.here](https://tarry.here)** 에서 받아요. macOS(Apple 실리콘, Intel)와 Windows용이 있어요. 폰 앱은 **[App Store](https://apps.apple.com/app/id6846407416)** (iPhone)와 **[Google Play](https://play.google.com/store/apps/details?id=app.tarry.mobile)** (Android)에서 받아요.

AI를 쓸 때만 더 필요한 게 있어요. Core PC에 엔진이 하나 이상 설치돼 있어야 해요.

| 엔진          | 설치                                                | 키                                   |
| ------------- | --------------------------------------------------- | ------------------------------------ |
| `Claude Code` | [code.claude.com](https://code.claude.com)          | `ANTHROPIC_API_KEY` (`sk-ant-...`)   |
| `Codex`       | [developers.openai.com/codex](https://developers.openai.com/codex) | `OPENAI_API_KEY` (`sk-...`) |
| `Ollama`      | [ollama.com](https://ollama.com)                    | 필요 없어요. PC에서 돌아요           |

Ollama는 앱에 들어 있지만 셋 중 가장 덜 검증됐어요.

---

## 사용법

1. 폰 앱이나 PC 앱을 설치하고 로그인해요. 할 일, 일정, 메모, 파일, 북마크를 바로 쓸 수 있고, 같은 계정의 기기에서 같이 보여요.
2. AI를 쓰려면 Claude Code나 Codex가 깔린 PC에 PC 앱을 설치하고, 설정의 **AI 어시스턴트**에서 켜요. API 키는 이 PC의 키체인에만 저장되고 서버로 가지 않아요.
3. 그 PC가 **Core PC**가 되고, PC와 폰에 채팅이 생겨요.
4. 채팅으로 부탁해요. 결과는 해당 탭에 저장돼서 바로 확인할 수 있어요.

| 이렇게 말하면                            | 여기에 들어가요                             |
| ---------------------------------------- | ------------------------------------------- |
| `금요일까지 주간 보고서 쓰기`              | Todo 탭. 마감과 알림이 붙어요               |
| `내일 오후 3시에 치과 일정 잡아줘`         | Calendar 탭과 Google 캘린더                 |
| `https://example.com/article`            | Bookmark 탭. 제목과 카테고리가 붙어요       |
| `지난주에 온 견적 메일 찾아줘`             | 채팅. 메일 내용을 인용해서 알려 줘요        |

Google은 설정에서 **Google 연결하기**를 누르면 돼요. Google 허용 창이 캘린더, Gmail 순서로 두 번 열려요. 메일함 열쇠는 Core PC에만 두고 캘린더 열쇠는 서버에 두기 때문이에요.

---

## AI 비용

태리는 무료이고 구독이 없어요. AI는 선택이에요. 켜면 엔진은 **내 API 키**로 돌기 때문에 사용량은 태리가 아니라 Anthropic이나 OpenAI에 내요.

| 엔진          | 쓸 수 있는 요금제 크레딧                                                              |
| ------------- | ------------------------------------------------------------------------------------- |
| `Claude Code` | Claude **Max는 매달 $100**, **Ultra는 매달 $200**어치 API 크레딧. Team은 최대 $500을 같이 써요 |
| `Codex`       | 없어요. ChatGPT Pro의 API 크레딧은 **API 키로 돌리는 Codex에는 적용되지 않아서** 일반 API 요금이 나와요 |
| `Ollama`      | 무료. 내 PC에서 돌아요                                                                 |

이미 Claude Max나 Ultra를 쓰고 있다면, 매달 나오는 API 크레딧으로 태리의 Claude 사용량을 낼 수 있어요.

1. claude.ai의 **Settings > Billing**에서 **API credits**를 찾아 **Link organization**을 눌러요.
2. 연결한 Claude Console 조직에서 API 키를 만들어요.
3. 그 키를 태리 설정의 **엔진 API 키**에 넣어요.

| 조건              | 내용                                                                |
| ----------------- | ------------------------------------------------------------------- |
| `대기 기간`       | 새로 구독했다면 해당 요금제를 7일 쓴 뒤부터 크레딧이 나와요          |
| `조직은 하나`     | 요금제 하나에 Console 조직 하나만 연결돼요. 바꾸려면 고객센터에 문의해야 해요 |
| `소멸`            | 안 쓴 크레딧은 결제 주기가 끝나면 사라지고 이월되지 않아요           |
| `같이 차감`       | 연결한 조직의 모든 API 키가 같은 잔액에서 빠져요                     |
| `Pro 요금제`      | 대상이 아니에요. Max, Ultra, Team만 나와요                           |

태리는 Claude나 ChatGPT 구독 로그인으로 돌지 않아요. 두 회사 모두 다른 앱이 구독 로그인으로 돌아가는 것을 제한하고 있어서, API 키가 허용된 방법이에요.

2026-12-19에 확인한 내용이에요. 요금제는 바뀌니까 믿고 쓰기 전에 공식 문서를 확인해 주세요: [Anthropic: 월간 API 크레딧](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans), [OpenAI: ChatGPT 구독자 API 크레딧](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions).

---

## 소스에서 빌드하기

배포된 앱은 만든 사람이 운영하는 서버에 연결돼요. 직접 돌리려면 Node 24, pnpm 11, Docker, Supabase CLI 2.x, Rust가 필요해요.

```bash
pnpm install
supabase start                        # Docker로 로컬 Postgres, 인증, Edge Functions를 띄워요
pnpm --filter @tarry/pc dev:env       # 로컬 스택 값으로 apps/pc/.env.local을 만들어요
pnpm typecheck && pnpm test
pnpm --filter @tarry/pc dev           # PC 앱을 브라우저로
cd apps/pc && pnpm tauri dev          # PC 앱을 데스크톱 창으로
pnpm --filter @tarry/mobile start     # 폰 앱 (Expo dev client)
cd apps/relay && npx wrangler dev     # 파일 릴레이
```

서버 없이 화면만 보려면 `apps/pc/.env.local`에 `VITE_TARRY_MOCK=1`을 넣어요. Gmail은 직접 만든 Google "데스크톱 앱" OAuth 클라이언트를 `VITE_GOOGLE_DESKTOP_CLIENT_ID`, `VITE_GOOGLE_DESKTOP_CLIENT_SECRET`에 넣어야 하고, 없으면 Gmail 칸에 준비 중이라고 나와요.

---

## 프로젝트 구조

```
tarry/
├── apps/
│   ├── pc/               # 데스크톱 앱 (Tauri + React)
│   ├── mobile/           # 폰 앱 (Expo + React Native)
│   ├── runtime/          # AI를 켠 Core PC에서 도는 부분: 엔진, 도구, 기억, Gmail
│   ├── relay/            # 파일 릴레이 (Cloudflare Worker)
│   └── web/              # tarry.here (Next.js)
├── packages/
│   ├── a2ui/             # 생성형 UI 카탈로그와 검증
│   ├── a2ui-react/       # PC용 A2UI 렌더러
│   ├── a2ui-native/      # 폰용 A2UI 렌더러
│   ├── client/           # PC와 폰이 같이 쓰는 데이터 계층
│   ├── notepad-editor/   # 메모 에디터 (Tiptap)
│   └── shared/           # 타입, 스키마, 암호화 도우미
├── supabase/             # 마이그레이션, Edge Functions, 테스트
└── docs/
    ├── ARCHITECTURE.md   # 각 부분이 서로 통신하는 방식
    ├── UI-CATALOG.md     # 태리가 그릴 수 있는 컴포넌트
    └── README-ko.md      # 한국어 README
```

### 스택

| 부분            | 기술                                                          |
| --------------- | ------------------------------------------------------------- |
| `PC`            | Tauri (Rust), React, Vite                                     |
| `모바일`        | Expo, React Native                                            |
| `런타임`        | Node, Claude Agent SDK, Model Context Protocol                |
| `백엔드`        | Supabase (Postgres, Auth, Edge Functions)                     |
| `파일 릴레이`   | Cloudflare Workers                                            |
| `기억`          | [ai-memory](https://github.com/akitaonrails/ai-memory)        |
| `에이전트 ↔ UI` | [AG-UI](https://docs.ag-ui.com), [A2UI](https://github.com/a2ui-project/a2ui) |
| `에디터`        | Tiptap                                                        |

---

## 라이선스

[MIT](../LICENSE)

---

<p align="center">
  Made by <a href="https://github.com/PeterCha90">Peter Cha</a>
</p>
