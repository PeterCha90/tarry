<p align="center">
  <img src="https://img.shields.io/badge/personal-assistant-blueviolet?style=for-the-badge" alt="Personal Assistant" />
  <img src="https://img.shields.io/badge/version-0.1.22-blue?style=for-the-badge" alt="Version" />
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-brightgreen?style=for-the-badge" alt="Platform" />
  <img src="https://img.shields.io/badge/license-MIT-green?style=for-the-badge" alt="License" />
</p>

<p align="center">
  <img src="docs/readme/tarry.webp" alt="Tarry, a goldendoodle" width="120" />
</p>

<h1 align="center">🐶 Tarry</h1>
<h3 align="center">태리, to-dos, calendar, notes and files in one place</h3>

<p align="center">
  Sign in and keep your <b>todos, calendar, notes, files and bookmarks</b> on your phone and PC.<br/>
  AI is optional: turn it on in the PC app and chat with <b>Claude Code, Codex, or Ollama</b> installed on your own PC.
</p>

<p align="center">
  One account. Works without AI. With AI on, the saved result is on screen.
</p>

<p align="center">
  <a href="https://apps.apple.com/app/id6846407416"><img src="https://tools.applemediaservices.com/api/badges/download-on-the-app-store/black/en-us?size=250x83" alt="Download on the App Store" height="40" align="middle" /></a>
  <a href="https://play.google.com/store/apps/details?id=app.tarry.mobile"><img src="https://play.google.com/intl/en_us/badges/static/images/badges/en_badge_web_generic.png" alt="Get it on Google Play" height="60" align="middle" /></a>
</p>

<p align="center">
  <b><a href="https://tarry.here">PC app for macOS and Windows: tarry.here</a></b>
</p>

<p align="center">
  <a href="https://www.producthunt.com/products/tarry?embed=true&utm_source=badge-featured&utm_medium=badge&utm_campaign=badge-tarry-2"><img src="https://api.producthunt.com/widgets/embed-image/v1/featured.svg?post_id=1372290&theme=light" alt="Tarry - A personal assistant that runs the AI on your own PC | Product Hunt" width="250" height="54" /></a>
</p>

---

<p align="center">
  <img src="docs/readme/overview-ko.png" alt="Tarry on the phone: pick a dog, ask in chat with AI on, and the result lands in the Todo, Calendar and Bookmark tabs" />
</p>

<p align="center">
  <img src="docs/readme/pc-todo-ko.png" alt="Tarry on the PC: the Todo tab with due dates, reminders and categories" width="820" />
</p>

---

**[🇰🇷 한국어 문서](docs/README-ko.md)**

---

## Features

Rows marked **(AI)** appear only when AI is on.

| Feature            | Description                                                                    |
| ------------------ | ------------------------------------------------------------------------------ |
| `💬 Chat`          | **(AI)** One chat history across the core PC, other PCs and the phone           |
| `🤖 AI engines`    | **(AI)** Runs Claude Code, Codex or Ollama installed on the core PC, with model and thinking level per engine |
| `✍️ Todo`          | Categories as tabs, due dates, reminders, drag to reorder                       |
| `🔖 Bookmark`      | Saved links get a title and picture. With AI on, a link dropped into chat is also sorted into a category |
| `🗓️ Calendar`      | Two-way Google Calendar sync, including shared and work calendars               |
| `✉️ Gmail`         | **(AI)** Finds and reads mail, writes drafts, and sends only after you approve a card    |
| `📝 Notes`         | A notepad with photos. With AI on, Tarry can read and edit it                   |
| `🔔 Reminders`     | Push notifications before a todo is due or an event starts                      |
| `📁 Files`         | Kept on the server until you delete them, 1 GB per account, 100 MB per file     |
| `🧠 Memory`        | **(AI)** What Tarry learns from your chats, kept on the core PC and shown as a map       |
| `🎨 Generative UI` | **(AI)** Tarry draws cards, forms and simple charts in chat (AG-UI + A2UI)               |
| `💸 Usage`         | **(AI)** Tokens and estimated cost per engine in settings                                |
| `🐶 Profile`       | Ten painted dogs to choose from, or your own picture and name                   |

Without AI, signing in is all it takes. The **core PC** is the one machine where you turn AI on: it runs the AI engines and keeps the memory. Other devices sign in to the same account and send requests to it. While the core PC is off, AI requests wait in a queue; todos, bookmarks, the calendar, notes and files keep working.

Files are encrypted, but the key is kept on the server with your account, so this is not end-to-end encryption against the operator.

Gmail is limited to test accounts until Google finishes verifying the app.

---

## Installation

Download the PC app for macOS (Apple silicon or Intel) or Windows from **[tarry.here](https://tarry.here)**. The phone apps are on the **[App Store](https://apps.apple.com/app/id6846407416)** (iPhone) and **[Google Play](https://play.google.com/store/apps/details?id=app.tarry.mobile)** (Android).

Only AI needs more: the core PC must have at least one engine installed.

| Engine        | Install                                             | Key                                  |
| ------------- | --------------------------------------------------- | ------------------------------------ |
| `Claude Code` | [code.claude.com](https://code.claude.com)          | `ANTHROPIC_API_KEY` (`sk-ant-...`)   |
| `Codex`       | [developers.openai.com/codex](https://developers.openai.com/codex) | `OPENAI_API_KEY` (`sk-...`) |
| `Ollama`      | [ollama.com](https://ollama.com)                    | None, it runs on the PC              |

Ollama is in the app but is the least tested of the three.

---

## Usage

1. Install the phone app or the PC app and sign in. Todos, calendar, notes, files and bookmarks work right away, on every device signed in to the same account.
2. To use AI, install the PC app on a PC that has Claude Code or Codex, open Settings, then **AI assistant**, and turn it on. Your API key is stored in this PC's keychain only and is never sent to a server.
3. That PC becomes the **core PC**, and chat appears on your PC and phone.
4. Ask in chat. The result is saved in the matching tab, where you can check it.

| You say                                  | Where it lands                              |
| ---------------------------------------- | ------------------------------------------- |
| `금요일까지 주간 보고서 쓰기`              | Todo tab, with the due date and a reminder  |
| `내일 오후 3시에 치과 일정 잡아줘`         | Calendar tab, and Google Calendar           |
| `https://example.com/article`            | Bookmark tab, with a title and a category   |
| `지난주에 온 견적 메일 찾아줘`             | Chat, with the mail quoted                  |

To connect Google, open Settings and press **Connect Google**. Google asks twice, first for the calendar and then for Gmail, because the key to your mailbox stays on the core PC while the calendar key is kept on the server.

---

## What the AI costs

Tarry is free and has no subscription. AI is optional. If you turn it on, the engines run on **your own API key**, so what they use is billed by Anthropic or OpenAI, not by Tarry.

| Engine        | Plan credit that applies                                                                 |
| ------------- | ---------------------------------------------------------------------------------------- |
| `Claude Code` | Claude **Max: $100** and **Ultra: $200** of API credits every month. Team plans get a shared pool of up to $500 |
| `Codex`       | None. ChatGPT Pro API credits **do not cover Codex run with an API key**; it is billed at standard API rates |
| `Ollama`      | Free, runs on your PC                                                                     |

If you already pay for Claude Max or Ultra, the monthly API credits cover Tarry's Claude usage. To use them:

1. On claude.ai, open **Settings > Billing**, find **API credits**, and select **Link organization**.
2. In the linked Claude Console organization, create an API key.
3. Paste that key into Tarry's Settings, under **Engine API keys**.

| Condition       | Detail                                                                      |
| --------------- | --------------------------------------------------------------------------- |
| `Waiting time`  | New subscribers get credits after seven days on an eligible plan            |
| `One organization` | A plan links to one Console organization, and only support can change it |
| `Expiry`        | Unused credits end with each billing cycle and do not roll over             |
| `Shared`        | Every API key in the linked organization draws from the same balance        |
| `Pro plan`      | Not included. The credits are for Max, Ultra and Team                       |

Tarry does not sign in with your Claude or ChatGPT subscription. Both companies restrict third-party apps from running on plan sign-in, so the API key is the supported way.

Checked on 2026-12-19. Plans change, so read the official pages before relying on these numbers: [Anthropic: monthly API credits](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans), [OpenAI: API credits for ChatGPT subscribers](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions).

---

## Build from source

The released apps talk to the maintainer's hosted backend. To run your own copy you need Node 24, pnpm 11, Docker, the Supabase CLI 2.x and Rust.

```bash
pnpm install
supabase start                        # local Postgres, auth and Edge Functions in Docker
pnpm --filter @tarry/pc dev:env       # writes apps/pc/.env.local from the local stack
pnpm typecheck && pnpm test
pnpm --filter @tarry/pc dev           # PC app in the browser
cd apps/pc && pnpm tauri dev          # PC app as a desktop window
pnpm --filter @tarry/mobile start     # phone app (Expo dev client)
cd apps/relay && npx wrangler dev     # file relay
```

To try the screens without a backend, set `VITE_TARRY_MOCK=1` in `apps/pc/.env.local`. Gmail needs your own Google "Desktop app" OAuth client in `VITE_GOOGLE_DESKTOP_CLIENT_ID` and `VITE_GOOGLE_DESKTOP_CLIENT_SECRET`; without them the Gmail section says it is not ready.

---

## Project Structure

```
tarry/
├── apps/
│   ├── pc/               # Desktop app (Tauri + React)
│   ├── mobile/           # Phone app (Expo + React Native)
│   ├── runtime/          # Runs on the core PC when AI is on: engines, tools, memory, Gmail
│   ├── relay/            # File relay (Cloudflare Worker)
│   └── web/              # tarry.here (Next.js)
├── packages/
│   ├── a2ui/             # Generative UI catalog and validation
│   ├── a2ui-react/       # A2UI renderer for the PC
│   ├── a2ui-native/      # A2UI renderer for the phone
│   ├── client/           # Data layer shared by the PC and the phone
│   ├── notepad-editor/   # Notes editor (Tiptap)
│   └── shared/           # Types, schemas and crypto helpers
├── supabase/             # Migrations, Edge Functions and tests
└── docs/
    ├── ARCHITECTURE.md   # How the parts talk to each other
    ├── UI-CATALOG.md     # Components the agent can draw (Korean)
    └── README-ko.md      # Korean README
```

### Stack

| Part            | Technology                                                    |
| --------------- | ------------------------------------------------------------- |
| `PC`            | Tauri (Rust), React, Vite                                     |
| `Mobile`        | Expo, React Native                                            |
| `Runtime`       | Node, Claude Agent SDK, Model Context Protocol                |
| `Backend`       | Supabase (Postgres, Auth, Edge Functions)                     |
| `File relay`    | Cloudflare Workers                                            |
| `Memory`        | [ai-memory](https://github.com/akitaonrails/ai-memory)        |
| `Agent ↔ UI`    | [AG-UI](https://docs.ag-ui.com), [A2UI](https://github.com/a2ui-project/a2ui) |
| `Editor`        | Tiptap                                                        |

---

## License

[MIT](LICENSE)

---

<p align="center">
  Made by <a href="https://github.com/PeterCha90">Peter Cha</a>
</p>
