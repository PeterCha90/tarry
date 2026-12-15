# AnnoKit (dev-only annotation overlay)

[AnnoKit](https://github.com/joinearlybird/annokit) (`@joinearlybird/annokit`, MIT) lets you tap any element in a
dev build running in the iOS Simulator or Android emulator, write what should change, and send it to a coding
agent. Each note carries the component name, its `file:line`, the screen's route, nearby text, the tap box, the
device and (optionally) a screenshot.

It lives in `src/dev/AnnoKit.tsx` and wraps the root layout (`src/app/_layout.tsx`) once. Per-screen markers come
from `expo-router` automatically; nothing in the screens changes.

## Dev builds only

- The package is `require`d only under `__DEV__`. Release builds inline `__DEV__ = false`, Metro drops the branch,
  and the store bundle carries a one-line passthrough (`({children}) => children`) instead of AnnoKit. Check it
  with `npx expo export --platform ios` and `grep -c joinearlybird dist/_expo/static/js/ios/*.js` (expect `0`).
- Even in a dev build it is a no-op until both env vars below are set and the server answers `GET /health`.
- The native peers (`react-native-view-shot`, `expo-sensors`, `expo-paste-input`) are autolinked into every native
  build, release included. Nothing calls them in release because the JS that uses them is not in the bundle.
  One store-upload risk to check before the first release build: `expo-sensors` compiles in CoreMotion pedometer
  code, and the app has no `NSMotionUsageDescription`, which App Store Connect can flag (ITMS-90683).

## Setup

1. Add to `apps/mobile/.env.local` (gitignored; placeholders are in `.env.example`):

   ```bash
   EXPO_PUBLIC_ANNOKIT_ENDPOINT=http://localhost:4788
   EXPO_PUBLIC_ANNOKIT_SESSION_ID=tarry
   ```

   `pnpm --filter @tarry/mobile dev-env` rewrites `.env.local`; add these two lines back after running it.
   Restart Metro after any change (`EXPO_PUBLIC_*` is inlined at bundle time).

2. Start the AnnoKit server from `apps/mobile` (see the next section for which mode).

3. Run a dev build: `pnpm --filter @tarry/mobile ios` (or `android`). After adding AnnoKit the first time, a native
   rebuild is required; a JS reload is not enough.

## Handing notes to the agent (no clipboard)

The simulator's clipboard does not always reach the Mac, so notes travel over HTTP to a local server instead.
Pick one:

- **AnnoKit runs the agent (default).** `cd apps/mobile && npx annokit server`. Each task you send from the app
  goes to the first coding agent on your `PATH` (Claude Code, Codex, ...), headless, in `apps/mobile`. It edits
  files in place, Metro hot-reloads, and the agent's reply appears in the task thread on the device.
  `--worktree` gives each task its own branch; `--agent=claude` picks one explicitly.
- **Your own agent session reads the notes.** `cd apps/mobile && npx annokit server --no-agent` only stores
  tasks. Then ask the agent you already have open (for example an Orca chat in this worktree) to read them:

  ```bash
  curl -s localhost:4788/sessions/tarry/annotations   # every task, with element, source file:line, comment
  curl -s localhost:4788/sessions/tarry/pending       # only the ones not sent yet
  ```

- **MCP (agentation-mcp).** AnnoKit also speaks to an `agentation-mcp` server (port 4747) in a compatibility
  mode, so an agent with that MCP server registered gets the notes as MCP tool calls. Screenshots and team notes
  are off in that mode. Set `EXPO_PUBLIC_ANNOKIT_ENDPOINT=http://localhost:4747`. Not exercised in this repo yet.

The stub keeps everything in memory (restart clears it) and listens on this Mac only. For a physical phone,
`HOST=0.0.0.0 npx annokit server` opens it to the LAN and prints the endpoint and token lines to use.

## Using it

- Tap the floating pencil button to arm the overlay. Shaking the device also toggles it (iOS Simulator:
  Device > Shake), but the button is the reliable way.
- Tap **Annotate**, then an element: it is outlined and named, for example the chat screen's dog avatar shows
  `ExpoImage · FloatingAgent.tsx:41`. Hold to pin a spot, or switch to Area or Draw from the chip at the top.
- Tap the label's **Annotate** chip, write the request, then **Create Agent Task** (agent) or **Comment** (team
  note). **Queue > Send all** hands queued tasks to the agent. With `--no-agent`, sending only marks them `sent`
  (they leave `/pending` but stay in `/annotations`).

## Android emulator

The emulator cannot reach the Mac's `localhost` directly. Either:

- `adb reverse tcp:4788 tcp:4788`, and keep `EXPO_PUBLIC_ANNOKIT_ENDPOINT=http://localhost:4788` (one `.env.local`
  works for both platforms; rerun after the emulator restarts), or
- set `EXPO_PUBLIC_ANNOKIT_ENDPOINT=http://10.0.2.2:4788`.

## With Orca's emulator pane

Orca's mobile emulator pane drives the same iOS Simulator or Android emulator, so nothing extra is needed:
attach the device (`orca emulator attach <device>`), run the dev build on it, and click in the pane exactly as you
would tap. Start the server with `--no-agent` when you want the Orca chat in this worktree to pick up the notes
with the `curl` above, or without it to let AnnoKit run its own agent.

Gotchas seen with Xcode 27:

- `expo run:ios` opens Xcode's Device Hub, which takes over simulator input; the pane then reports that taps
  cannot reach the device. Quit Device Hub and attach again. Quitting it also shuts down every booted simulator,
  so reattach (which boots the device) and reopen the app with
  `xcrun simctl openurl <udid> "tarry://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081"`.
- Text sent from the pane goes through the simulator's hardware keyboard layout. With the Korean layout active,
  English text comes out as jamo; switch the simulator keyboard to English, or type the note in Korean.

## If nothing appears

1. `curl localhost:4788/health` should answer `{"status":"ok","protocolVersion":1,...}`.
2. Both env vars are in `.env.local`, and Metro was restarted after editing it.
3. The Metro console logs `[annokit] ...` lines when activation fails.
