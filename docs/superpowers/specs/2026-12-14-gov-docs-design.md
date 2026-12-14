# Issuing public documents through the Core PC browser (design)

Date: 2026-12-14. Branch: `feat/gov-docs`.

## What the user asked for

When the user asks Tarry for a public document (주민등록등본 and the like), Tarry should:

1. check whether the Core PC has a browser it can drive (ego lite, else Aside),
2. ask the user for the identity details the site needs, with the authentication method offered as choices,
3. type those details into the site itself and send the authentication request,
4. and, once the user approves on their phone, issue the document and hand it over.

## Decisions (agreed in chat)

| Topic | Decision |
| --- | --- |
| Who drives the browser | The engine (Claude / Codex) navigates with ego lite or Aside, as it already does with ego lite. |
| Identity values | Never seen by the model. They go from the user's device, encrypted, to the runtime, which types them into the page itself. |
| Auth methods | Read from the site at run time (whatever 간편인증 providers it shows), offered as choices; the method used last is offered first. |
| What is never asked for | 주민등록번호 뒷자리, 공동인증서 / 금융인증서 passwords, card or bank details. |
| CAPTCHA (보안문자) | The image is shown to the user, the user types the text. Never solved automatically. |
| Fees | The flow stops at any payment screen and hands the browser to the user. |
| First site | 정부24 only (등본, 초본 and other free documents). 홈택스 and 대법원 전자가족관계등록 later, same structure. |
| Result | Saved as PDF when the site allows it, put into 저장소 "서류" (en "Documents") with `save_to_storage`; the chat says so. If the site allows no file, the issued page stays open on the PC for the user. |

## Flow

```
user: "주민등록등본 떼줘"
  └─ engine: gov_doc_guide({ site: 'gov24' })            → playbook + which browser is available
  └─ engine: browser (ego lite / Aside): 정부24 → 등본 신청 → 로그인 → 간편인증
  └─ engine: reads the provider list and the field selectors from a snapshot
  └─ engine: request_identity({ site, document, methods, fields })
        └─ IdentityRequest card on the phone and PC chat
        └─ user picks a method, types name / birth date / phone / carrier, taps 보내기
        └─ values sealed with the account file key → agent_jobs action → runtime opens them → vault (memory, 10 min)
        └─ engine gets { secret_ref, method, fields } only
  └─ engine: browser click on the chosen provider
  └─ engine: browser_fill_secret({ secret_ref, field, target, selector }) per field   (runtime types the value)
  └─ engine: browser click 인증 요청
  └─ engine: confirm_action("카카오톡에서 인증을 승인한 뒤 '승인했어요'를 눌러 주세요")
  └─ engine: browser click 인증 완료, checks it is logged in
  └─ engine: issuance options (past addresses etc.) as choices if the site asks
  └─ engine: issue, download the PDF into the working folder
  └─ engine: save_to_storage({ path, folder: '서류' }); tells the user; finishes the browser space
  └─ runtime: vault entry wiped at the end of the run
```

A CAPTCHA anywhere in the flow: `request_captcha` shows the element's screenshot to the user, the typed text
comes back through the same sealed path and is filled with `browser_fill_secret`.

## Components

### Runtime (`apps/runtime`)

**`src/browser/detect.ts`**: which browser the run may use.
- ego lite: `capabilities.egoInstalled` (existing detection) and the `ego-browser` binary on PATH or
  `~/.local/bin`.
- Aside: the `aside` binary on PATH or `~/.local/bin`.
- Returns `'ego' | 'aside' | null`, ego first. Cached per run.

**`src/browser/driver.ts`**: the runtime's own, minimal use of the browser, only for what must not pass
through the model.

```ts
type BrowserTarget =
  | { browser: 'ego'; spaceId: number; page: string }      // e.g. { spaceId: 7, page: 'p1' }
  | { browser: 'aside'; targetId: string };

interface BrowserDriver {
  fill(target: BrowserTarget, selector: string, value: string): Promise<void>;
  screenshotElement(target: BrowserTarget, selector: string): Promise<Uint8Array>; // PNG, for CAPTCHA
}
```

- ego: spawns `ego-browser nodejs` with the script on **stdin** (never in argv, so the value does not show in
  `ps`). The script does `await taskSpace(spaceId)` then `task.page(label).fill(selector, value)`. The value
  goes into the script as `JSON.stringify(value)`. stdout and stderr are checked for success and never logged
  when they could echo the value.
- Aside: `aside repl` with the script on stdin, `attachBrowserTab(targetId)` then `page.fill`. Works only if
  the REPL accepts a non-TTY stdin: verified in the spike (step 0); if it does not, Aside is offered for
  navigation only and identity filling needs ego lite.
- 30 s timeout per call; an error says which step failed, never the value.

**`src/secrets/vault.ts`**: `SecretVault`.
- `request(surfaceId)`: pending entry, resolved by the sealed action or cancelled.
- On resolve: `{ ref, method, values: Map<field, string> }` kept in memory, keyed by a random `secret_ref`.
- Expires 10 min after submit, or when the run ends, whichever comes first. `wipe(ref)` on expiry, on
  cancel, on a newer request for the same run.
- Honest limit: JS strings cannot be zeroed; the vault drops every reference and never copies values into
  logs, results, surfaces, the DB or memory.

**Tools (`src/tools/gov.ts`)**

| Tool | Input | Returns to the model |
| --- | --- | --- |
| `gov_doc_guide` | `{ site: 'gov24' }` | The playbook text for the site and `{ browser: 'ego' \| 'aside' \| null }`. With `null`: tells the model to suggest installing ego lite and stop. |
| `request_identity` | `{ site, document, methods: [{ id, label }], fields: ('name' \| 'birthdate' \| 'phone' \| 'carrier')[] }` | `{ secret_ref, method, fields }` after submit; `{ decision: 'cancelled' \| 'timeout' }` otherwise. Waits up to 10 min, like `confirm_action`. |
| `request_captcha` | `{ target, image_selector }` | `{ secret_ref, fields: ['captcha'] }` |
| `browser_fill_secret` | `{ secret_ref, field, target, selector }` | `{ filled: true }` or an error. Never the value. |

`methods` is what the page offers; the runtime puts the last used method first (stored in
`<stateDir>/gov.json`, method id only). `carrier` is a fixed list (SKT, KT, LG U+, 알뜰폰 SKT/KT/LG U+).

**Playbook (`src/gov/playbook.ts`)**: plain text returned by `gov_doc_guide`, not in the main prompt:
the 정부24 steps, "never type identity values yourself, use `browser_fill_secret`", "공동인증서 / 금융인증서:
hand off", "payment: hand off", "CAPTCHA: `request_captcha`", "download into the working folder, then
`save_to_storage` to 서류", "finish the space; keep the result page only when no file could be saved".

**Prompt**: one line in each language: public-document requests start with `gov_doc_guide`.

**Engine permissions**: when Aside is the browser, allow the `aside` command the way `EGO_BASH_RULE` allows
`ego-browser` (`src/engines/claude.ts`, `codex.ts`).

**Jobs**: a new chat action `secure.submit` (`{ surfaceId, sealed }`) and `secure.cancel` (`{ surfaceId }`),
handled next to `confirm.approve` in `jobs/processor.ts`. `sealed` is opened with the account file key (the
`fileKey` helper from `storage/relay.ts`, exported and shared).

### Shared (`packages/a2ui`, `packages/shared`)

- Two components: `IdentityRequest { title, site, document, methods, recommended?, fields }` and
  `CaptchaRequest { title, image }` (image: data URL, PNG under 200 KB).
- Actions `secure.submit` and `secure.cancel` in `ACTION_NAMES`, classified `agent` / `chat`.
- The surface data model never holds the values: these components keep input in local state only, so
  `persistSurface` and the message history never see them.

### PC and phone (`packages/a2ui-react`, `packages/a2ui-native`, both apps)

- Renderers for both components. Method choice as a radio list with the recommended one first and marked;
  fields with the right keyboard (phone pad, date) and autofill hints for name and phone.
- 보내기: `encryptBytes(fileKey, JSON)` → base64url → `secure.submit`. Afterwards the card shows "보냈어요"
  and clears its state. 취소 → `secure.cancel`.
- The card says in one line why the details are needed and that Tarry does not keep them.
- `MOBILE_UNSUPPORTED` stays as is: both components must render on the phone, since approval happens there.

## Error handling

| Case | Behaviour |
| --- | --- |
| No browser on the Core PC | Say so; suggest ego lite (existing hint). Nothing else happens. |
| Core PC offline | The usual offline reply; the card is never shown. |
| Input card not answered in 10 min | Tool returns `timeout`; the model says so and finishes the space. |
| Approval not done in 5 min | `confirm_action` times out; the model hands the browser to the user. |
| Site rejects the details | The model reads the error, asks again with a new `request_identity` (the old ref is wiped). At most 2 retries, then hand off. |
| Site layout changed, selector not found | `browser_fill_secret` fails with the step; the model retries once from a fresh snapshot, then hands off. |
| User takes control of the browser | Stop (ego lite rule); say where it stopped. |
| Payment, 공동인증서, unknown security plug-in | Hand off with a one-line explanation. |
| Save to 저장소 fails | The PDF stays in the working folder; the reply gives its path. |

## Privacy and legal

- Identity values cross the server only as ciphertext in `agent_jobs.payload` (account file key, the same E2E
  scheme as 저장소 files). They are never stored in plain text anywhere, never sent to an AI provider.
- The issued PDF holds personal data; it lives in 저장소 (E2E) and the working folder on the user's PC.
- The privacy policy gets a short section on this processing before release (needs the user's go-ahead to
  deploy).
- 정부24 terms on automated access are checked before any public launch. For now the feature is for the
  user's own use on their own PC.

## Testing

- **Unit (runtime)**: vault TTL, wipe on run end and cancel; `request_identity` / `browser_fill_secret`
  results never contain a submitted value (asserted on the result text); sealed action opened with the
  account key, a wrong key rejected; ego driver puts the value on stdin and not in argv, and escapes quotes
  and newlines; detection order; playbook returned with `browser: null` guidance.
- **Unit (a2ui)**: schemas, action classification, the components keep no values in the data model.
- **Renderer tests (PC, phone)**: method choices with the recommended one first; submit calls encrypt and
  sends `secure.submit` with ciphertext only; the card clears after submit.
- **Flow test**: a fake `BrowserDriver` and a scripted engine run the whole sequence; the fake records the
  values it was asked to fill, and the transcript, surfaces and DB rows are checked to not contain them.
- **Manual**: the spike below, then one real issuance by the user on the Core PC.

## Step 0: spike on the user's PC (before building)

Without logging in:
1. ego lite: open 정부24, reach the 주민등록등본 application and the 간편인증 screen; record the provider list
   and the field selectors.
2. Aside: does `aside repl` take a script on stdin without a TTY, and can it attach to an existing tab?

With the user, once: a real 간편인증 and issuance, to learn whether the document can be saved as PDF and
what the output step looks like. The playbook is written from what this shows.

## Out of scope

홈택스, 대법원 전자가족관계등록, 건강보험공단 and other sites; paid documents; 공동인증서 / 금융인증서;
documents for someone else (대리 발급); keeping identity details between requests.
