<p align="center">
  <img src="https://img.shields.io/badge/personal-assistant-blueviolet?style=for-the-badge" alt="Personal Assistant" />
  <img src="https://img.shields.io/badge/version-0.1.0-blue?style=for-the-badge" alt="Version" />
  <img src="https://img.shields.io/badge/status-planning-orange?style=for-the-badge" alt="Status: Planning" />
</p>

<h1 align="center">🐶 Tarry</h1>
<h3 align="center">태리, a one-person assistant that lives on your own PC</h3>

- 내 메인 PC에 설치된 AI(Claude Code, Codex, Ollama)를 폰이나 다른 PC에서 채팅으로 부르고, 할 일, 북마크, 일정, 장기 기억까지 한 채팅에서 관리하는 1인 전용 비서예요.

---

```
You  ▸ 금요일까지 보고서 쓰기
🐶   ▸ ✍️ Todo에 추가했어요 · 업무 · 마감 12/11 (금) 18:00 · 2시간 전에 알려드릴게요

You  ▸ https://example.com/react-compiler-deep-dive
🐶   ▸ 🔖 개발 > React 카테고리에 저장했어요

You  ▸ (engine: Codex) 어제 Claude랑 하던 리팩터링 이어서 해줘
🐶   ▸ 🧠 handoff를 받았어요. auth 모듈 분리까지 끝났고, 테스트 2개가 남아 있어요
```

> PRD 기준 예시 화면이에요. 아직 구현된 기능은 없어요.

---

**[🇺🇸 English](../README.md)**

---

## 기능

| 기능              | 설명                                                              |
| ----------------- | ----------------------------------------------------------------- |
| `💬 채팅`         | Core PC, 추가 PC, 모바일이 같은 채팅 기록을 공유                  |
| `🤖 AI 엔진`      | Core PC에 설치된 Claude Code, Codex, Ollama를 실행                |
| `✍️ Todo`         | 카테고리별 탭 + 전체 탭, Task별 마감일                            |
| `🔖 Bookmark`     | 채팅에 던진 링크를 저장하고 Agent가 카테고리를 스스로 분류        |
| `🗓️ Calendar`     | Google 캘린더 양방향 동기화와 CRUD, Google 로그인 필수            |
| `🔔 알림`         | Todo 마감, 일정 시작 2시간 전 푸시 알림 (기본값)                  |
| `📁 파일 릴레이`  | 모든 기기에 전달되면 릴레이와 저장소에서 삭제, 최대 2일 보관      |
| `🧠 메모리`       | ai-memory로 장기 기억과 엔진 간 인수인계, Core PC에만 저장        |
| `🎨 Generative UI`| Agent가 AG-UI + A2UI로 카드, 폼, 간단한 차트를 채팅 안에 그림     |
| `🐶 Agent 프로필` | 기본 강아지 프로필 10종, 또는 원하는 이미지와 이름                |

**Core PC**는 AI 엔진과 메모리 서버를 돌리는 단 한 대의 PC예요. 다른 기기는 같은 계정으로 로그인해서 Supabase를 거쳐 요청을 보내요. Core PC가 꺼져 있으면 AI 요청은 대기열에 쌓이고, Todo, 북마크, 일정은 그대로 동작해요.

### 기술 스택

| 구분            | 기술                                |
| --------------- | ----------------------------------- |
| `Mobile`        | React Native                        |
| `PC`            | React + Tauri                       |
| `Backend`       | Supabase                            |
| `파일 릴레이`   | Cloudflare (Workers, R2)            |
| `메모리`        | [ai-memory](https://github.com/akitaonrails/ai-memory) |
| `Agent ↔ UI`    | [AG-UI](https://docs.ag-ui.com) 1.0 |
| `Generative UI` | [A2UI](https://github.com/a2ui-project/a2ui) v0.9.1 |
| `PC 디자인`     | [Astryx](https://astryx.atmeta.com/) |

Agent가 그릴 수 있는 컴포넌트 목록은 [`UI-CATALOG.md`](UI-CATALOG.md)에 있어요.

---

## 설치

아직 설치할 수 없어요. 기획 단계이고, 제품 명세는 [`PRD.md`](../PRD.md)에 있어요.

---

## 프로젝트 구조

```
tarry/
├── docs/
│   ├── README-ko.md   # 한국어 README
│   └── UI-CATALOG.md  # A2UI 컴포넌트 카탈로그
├── PRD.md             # 제품 요구사항 문서
└── README.md
```

---

## 라이선스

아직 정하지 않았어요. All rights reserved.

---

<p align="center">
  Made by <a href="https://github.com/PeterCha90">Peter Cha</a>
</p>
