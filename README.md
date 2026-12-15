<p align="center">
  <img src="https://img.shields.io/badge/personal-assistant-blueviolet?style=for-the-badge" alt="Personal Assistant" />
  <img src="https://img.shields.io/badge/version-0.1.0-blue?style=for-the-badge" alt="Version" />
  <img src="https://img.shields.io/badge/status-planning-orange?style=for-the-badge" alt="Status: Planning" />
</p>

<h1 align="center">🐶 Tarry</h1>
<h3 align="center">태리, a one-person assistant that lives on your own PC</h3>

<p align="center">
  Chat from your phone or any PC, and Tarry runs the AI already installed on your main PC,<br/>
  <b>Claude Code, Codex, and Ollama</b>, with <b>todos, bookmarks, calendar, and long-term memory</b> in one chat.
</p>

<p align="center">
  One user. One core PC. Files gone once delivered.
</p>

---

```
You  ▸ 금요일까지 보고서 쓰기
🐶   ▸ ✍️ Todo에 추가했어요 · 업무 · 마감 12/11 (금) 18:00 · 2시간 전에 알려드릴게요

You  ▸ https://example.com/react-compiler-deep-dive
🐶   ▸ 🔖 개발 > React 카테고리에 저장했어요

You  ▸ (engine: Codex) 어제 Claude랑 하던 리팩터링 이어서 해줘
🐶   ▸ 🧠 handoff를 받았어요. auth 모듈 분리까지 끝났고, 테스트 2개가 남아 있어요
```

> Concept sample from the PRD. Nothing is implemented yet.

---

**[🇰🇷 한국어 문서](docs/README-ko.md)**

---

## Features

| Feature           | Description                                                                 |
| ----------------- | --------------------------------------------------------------------------- |
| `💬 Chat`         | One chat history synced across the core PC, extra PCs, and mobile           |
| `🤖 AI engines`   | Runs Claude Code, Codex, or Ollama installed on the core PC                 |
| `✍️ Todo`         | Categories as tabs plus an "All" tab, due date per task                     |
| `🔖 Bookmark`     | Links dropped into chat are saved and sorted into categories by the agent   |
| `🗓️ Calendar`     | Two-way Google Calendar sync with full CRUD, Google sign-in required        |
| `🔔 Reminders`    | Push notification 2 hours before a todo is due or an event starts (default) |
| `📁 File relay`   | Deleted from relay and storage once every device has it, 2 days at most     |
| `🧠 Memory`       | Long-term memory and engine handoff via ai-memory, stored on the core PC only |
| `🎨 Generative UI`| The agent draws cards, forms, and simple charts in chat via AG-UI + A2UI    |
| `🐶 Agent profile`| 10 default puppy profiles, or your own image and name                       |

The **core PC** is the one machine that runs the AI engines and the memory server. Other devices sign in to the same account and send requests through Supabase. If the core PC is offline, AI requests queue up; todos, bookmarks, and calendar keep working.

### Stack

| Part            | Technology                          |
| --------------- | ----------------------------------- |
| `Mobile`        | React Native                        |
| `PC`            | React + Tauri                       |
| `Backend`       | Supabase                            |
| `File relay`    | Cloudflare (Workers, R2)            |
| `Memory`        | [ai-memory](https://github.com/akitaonrails/ai-memory) |
| `Agent ↔ UI`    | [AG-UI](https://docs.ag-ui.com) 1.0 |
| `Generative UI` | [A2UI](https://github.com/a2ui-project/a2ui) v0.9.1 |
| `PC design`     | [Astryx](https://astryx.atmeta.com/) |

The component list the agent can draw is in [`docs/UI-CATALOG.md`](docs/UI-CATALOG.md).

---

## Installation

Not available yet. Tarry is in the planning stage; the product spec is in [`PRD.md`](PRD.md).

---

## Project Structure

```
tarry/
├── docs/
│   ├── README-ko.md   # Korean README
│   └── UI-CATALOG.md  # A2UI component catalog (Korean)
├── PRD.md             # Product requirements (Korean)
└── README.md
```

---

## License

No license yet. All rights reserved.

---

<p align="center">
  Made by <a href="https://github.com/PeterCha90">Peter Cha</a>
</p>
