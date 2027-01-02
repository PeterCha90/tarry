# 선택 기능 AI와 Core PC 없는 태리 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 로그인만 하면 할 일, 캘린더, 메모장, 보관소, 북마크, 알림이 PC 없이도 돌아간다. AI(채팅, 기억, 위키)는 PC 설정에서 켠 사람에게만 보인다.

**Architecture:** AI가 켜졌는지는 계정에 해제되지 않은 Core 기기가 있는지로 정한다. 기기는 로그인 뒤 스스로 등록되고, `set_core`가 PC를 Core로 올리거나 내린다. 보관소 파일은 릴레이(R2)에 지울 때까지 남고, 용량은 릴레이가 계정당 1GB로 막는다. 북마크 미리보기는 Supabase 엣지 함수가 가져온다. 두 앱은 `@tarry/client`의 같은 함수를 쓰고 화면만 따로 만든다.

**Tech Stack:** Postgres, pgTAP, Deno 엣지 함수, Cloudflare Worker, R2, Durable Object, TypeScript, Tauri 2, React 19, vitest, Expo 58, expo-router, jest, Next.js.

**Spec:** `docs/superpowers/specs/2027-01-01-optional-ai-design.md`, `docs/superpowers/specs/2027-01-01-no-core-pc-design.md`. 둘이 다르면 optional-ai가 이긴다.

## Global Constraints

- 이미 있는 마이그레이션 파일은 고치지 않는다. 새 파일만 더한다. 새 마이그레이션은 행, 열, 표, 함수를 지우지 않는다.
- 옛 앱이 계속 돌아야 한다. `register_device`, `create_pairing_code`, `claim_pairing_code`, `revoke_device`, `pair-device`, `force-release-core`, `is_core`, `restore_requested_at`, `restored_at`은 서버에 그대로 둔다.
- 이미 Core가 있는 계정은 업데이트 뒤에도 AI가 켜져 있고 첫 화면이 채팅이다.
- 용량: 계정당 `1_073_741_824` 바이트. 파일 하나는 지금처럼 `104_857_600` 바이트까지. 서버가 막는다.
- 기기: 계정당 활성 10대. 이미 10대가 넘는 계정의 기기는 그대로 둔다.
- 북마크 미리보기: 5초, 1,000,000바이트, 계정당 1분에 30번.
- 기기 등록이 실패해도 할 일, 북마크, 캘린더, 메모장 글은 막지 않는다.
- 사용자에게 보이는 글은 한국어와 영어 둘 다. 한국어는 해요체. 긴 줄표는 쓰지 않는다.
- 소스 주석은 영어로, 이유만 짧게.
- `refactor/remove-ai` 브랜치(`1a1ae95`)는 합치지 않는다. 필요한 파일만 `git show 1a1ae95:<path>`로 읽어 옮긴다.
- 하지 않는 것: 강아지 기능, 젬, 태리가 비용을 내는 AI, 폰에서 AI 켜기, Ollama, 서버의 옛 함수 지우기, 배포, 스토어 제출, 푸시, 병합.
- 커밋 메시지 끝에 한 줄을 둔다: `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`
- 같은 웨이브의 작업은 한 작업 폴더를 함께 쓴다. 자기 경로만 `git add <path>`로 더한다. `git add -A`, `git stash`는 쓰지 않는다.
- `pnpm build:packages`와 `pnpm --filter @tarry/relay run build`는 `dist`를 다시 만든다. 병렬 작업 안에서 돌리지 않는다. 진행자가 웨이브 사이에 한 번 돌린다. 예외는 Task 4의 마지막 단계다(그 웨이브에서 `packages/`를 쓰는 작업은 Task 4뿐이다).

## Review Focus

1. AI가 켜진 계정이 비행기 모드로 앱을 켠다. 기기 목록을 못 읽어도 채팅이 사라지지 않는다. 마지막으로 안 값을 계정별로 기억한다. → Task 4, 6, 7
2. 다른 기기에서 로그아웃시킨 폰이 같은 세션으로 다시 등록해 되살아나면 안 된다. → Task 1, 6, 7
3. 한 기기에서 계정을 바꿔 로그인한다. 앞 계정의 기기 id와 기억한 AI 상태를 쓰면 안 된다. → Task 4, 6, 7
4. `set_core(on)`은 됐는데 사이드카가 안 뜬다. 또는 사이드카는 멈췄는데 `set_core(off)`가 실패한다. 화면과 서버 상태가 어긋나지 않는다. → Task 6, 10
5. Supabase가 잠깐 죽은 시각에 릴레이 청소가 돈다. 주인을 확인하지 못한 보관 파일을 하나도 지우면 안 된다. → Task 2

---

## 계약 (Interface contract)

병렬 작업은 이 절만 믿고 시작한다. 이름을 바꿔야 하면 멈추고 진행자에게 알린다.

### SQL (Task 1이 만든다)

| 함수 | 반환 | 부를 수 있는 쪽 |
|---|---|---|
| `public.register_this_device(p_device_type text, p_device_name text, p_platform text, p_public_key text)` | `public.devices` | `authenticated`, `service_role` |
| `public.set_core(p_device_id uuid, p_on boolean)` | `public.devices` | `authenticated`, `service_role` |
| `public.sign_out_device(p_device_id uuid)` | `public.devices` | `authenticated`, `service_role` |
| `public.unreferenced_transfers(p_ids uuid[])` | `setof uuid` | `service_role`만 |
| `public.consume_bookmark_preview(p_user_id uuid)` | `integer` | `service_role`만 |

다섯 함수 모두 `security definer set search_path = ''`이고, 앱이 부르는 셋은 `auth.uid()`로만 계정을 정한다.

`register_this_device`
- 항상 `is_core = false`. JWT의 `session_id`를 행에 적는다. `last_seen_at = now()`.
- 계정별 advisory lock을 잡는다. 이 세션에 묶인 활성 행이 있으면 그 행을 돌려주고, 공개 키가 다르면 키만 바꾼다.
- 활성 행은 없고 이 세션에 묶인 해제된 행이 있으면 `device_revoked`.
- 오류: `not_authenticated` (28000), `no_session_id` (22023), `invalid_device_type` (23514), `device_revoked` (42501), `device_limit_reached` (54000).

`set_core`
- 내 활성 기기만. 아니면 `device_not_found` (P0002). 폰이면 `core_device_must_be_pc` (23514). 다른 활성 Core가 있으면 `core_device_exists` (23505). 로그인이 없으면 `not_authenticated` (28000).
- 같은 값으로 다시 불러도 성공한다. `false`는 `is_core`만 바꾼다. 다른 것은 지우지 않는다.
- `p_on`이 null이면 `invalid_core_value` (22023).

`sign_out_device`
- `revoked_at = now()`, `is_core = false`, `push_token = null`. 그 기기의 auth 세션을 지운다. 같은 세션에 묶인 다른 활성 기기가 있으면 세션은 둔다. 오류는 `not_authenticated`, `device_not_found`.

`unreferenced_transfers`
- 받은 id 가운데 `storage_files.transfer_id`에도, `messages.attachment_transfer_ids`에도 없는 것만 돌려준다.

`consume_bookmark_preview`
- 허용하면 `0`. 최근 60초에 이미 30번이면 기다릴 초(1에서 60)를 돌려주고 횟수는 늘리지 않는다. 행 잠금으로 동시에 불러도 30을 넘지 않는다.

### 릴레이 (Task 2가 만든다)

모두 지금의 릴레이 토큰을 쓴다. 오류 본문은 `{ error: RelayErrorCode, message: string }`.

| 경로 | 요청 | 응답 | 오류 |
|---|---|---|---|
| `POST /files` | 지금과 같음 | 201 `TransferInfo` | 507 `quota_exceeded`, 그 밖은 지금과 같음 |
| `POST /files/exists` | JSON `{ ids: string[] }`, uuid 1개에서 1000개 | 200 `{ missing: string[] }` | 400 `bad_request` |
| `POST /files/:id` | 본문과 헤더는 `POST /files`와 같음 | 200 `TransferInfo` | 404 `not_found`, 409 `already_exists`, 409 `size_mismatch`, 507 `quota_exceeded`, 503 `upstream_unavailable` (서버 확인이 실패했을 때, 다시 시도해도 됨) |
| `GET /usage` | 없음 | 200 `{ used_bytes: number, quota_bytes: number }` | 없음 |
| `DELETE /files/:id` | 지금과 같음 | 204 | 404 `not_found` |

`src/protocol.ts`가 내보낼 것:

```ts
export const QUOTA_BYTES = 1_073_741_824;
export const ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;
export const MAX_EXISTS_IDS = 1000;
export const RETAINED_EXPIRES_AT = '9999-12-31T00:00:00.000Z';
export interface FilesExistsResult { missing: string[] }
export interface UsageInfo { used_bytes: number; quota_bytes: number }
// RelayErrorCode gains: 'quota_exceeded' | 'already_exists' | 'size_mismatch'
```

`src/client.ts`의 `RelayClient` 새 메서드:

```ts
missingFiles(ids: readonly string[]): Promise<string[]>; // splits into chunks of MAX_EXISTS_IDS
restoreFile(id: string, data: UploadBody, opts?: UploadFileOptions): Promise<TransferInfo>;
usage(): Promise<UsageInfo>;
```

규칙
- `retain` 파일의 `expires_at`은 응답과 `file_transfers` 모두 `RETAINED_EXPIRES_AT`이다. `retain`이 아니면 48시간 그대로다.
- 사용량은 R2의 `${user_id}/` 아래 객체 크기 합이다. 클라이언트가 쓸 수 있는 `storage_files.size`는 쓰지 않는다.
- `POST /files/:id`는 **같은 id로** 다시 올린다. 로컬 사본이 그 id로 저장돼 있기 때문이다. `storage_files`에 이 계정의 행이 없으면 404. `file_transfers` 행이 있는데 크기가 다르면 `size_mismatch`.
- 용량에서 빼주는 것은 `file_transfers.created_at`이 `BACKFILL_BEFORE`보다 앞선 전송뿐이다. 나머지 다시 올리기는 용량을 따른다.

### 엣지 함수 `bookmark-preview` (Task 3이 만든다)

- 요청: `POST`, 사용자 JWT, `{ url: string }`
- 200: `{ url: string, title: string | null, description: string | null, thumbnail: string | null, reason: 'timeout' | 'fetch_failed' | null }`
- 오류: 400 `invalid_url`, 400 `blocked_url`, 429 `rate_limited`와 `retry_after_seconds: number`, 401은 공통 처리
- 페이지가 느리거나 죽은 것은 오류가 아니다. 글 세 칸이 `null`이고 `reason`이 찬다. 1,000,000바이트에서 읽기를 끊고 그때까지 받은 것으로 해석한다.

### `packages/shared` (Task 4가 만든다)

```ts
export const DEVICE_LIMIT = 10;
/** Any expiry past this moment means "kept until deleted". */
export const RETAINED_AFTER_MS = Date.parse('9000-01-01T00:00:00.000Z');
export function isRetainedTransfer(t: Pick<FileTransfer, 'expires_at'>): boolean;
```

`storageFileExpiresAt`과 `RELAY_FILE_TTL_MS`는 쓰는 곳이 Task 11에서 사라진다. 지우는 것은 Task 16이다.

### `packages/client` (Task 4가 만든다)

```ts
// devices.ts
export interface RegisterThisDeviceInput { type: DeviceType; name: string; platform: DevicePlatform; publicKey?: string; deviceId?: string | null }
export interface RegisteredDevice { device: Device; created: boolean }
// added to DevicesApi
ensureRegistered(input: RegisterThisDeviceInput): Promise<RegisteredDevice>;
setCore(deviceId: string, on: boolean): Promise<Device>;
signOutDevice(deviceId: string): Promise<Device>;
/** devices undefined = not loaded; null = not known yet */
export function deriveAiEnabled(devices: readonly Device[] | undefined, remembered: boolean | null): boolean | null;

// types.ts: added to RelayClient, all optional so existing fakes keep compiling
remove?(transferId: string): Promise<void>;
missing?(transferIds: readonly string[]): Promise<string[]>;
restore?(transferId: string, input: RelayUploadInput): Promise<RelayTransfer>;
usage?(): Promise<StorageUsage>;
export interface StorageUsage { usedBytes: number; quotaBytes: number }

// storage.ts: added to StorageApi; deleteFile keeps its signature and now removes the blob too
usage(): Promise<StorageUsage>;

// backfill.ts (new)
export interface BackfillDeps {
  files: readonly StorageFile[];
  relay: Required<Pick<RelayClient, 'missing' | 'restore'>>;
  /** this device's copy, or null */
  readLocal(file: StorageFile): Promise<Uint8Array | null>;
  signal?: AbortSignal;
}
/** All three hold transfer ids. */
export interface BackfillResult { restored: string[]; notFound: string[]; failed: string[] }
export function backfillMissingFiles(deps: BackfillDeps): Promise<BackfillResult>;

// bookmarks.ts: added to BookmarksApi
export interface BookmarkPreview { url: string; title: string | null; description: string | null; thumbnail: string | null; reason: 'timeout' | 'fetch_failed' | null }
preview(url: string): Promise<BookmarkPreview>;
/** Writes only the columns that are still null. null = nothing was written. */
fillPreview(bookmark: Bookmark): Promise<Bookmark | null>;

// errors.ts: TarryErrorCode gains
'device_limit_reached' | 'device_revoked' | 'quota_exceeded' | 'rate_limited' | 'blocked_url' | 'invalid_url'
```

- `ensureRegistered`: `input.deviceId`(PC) 또는 `keyStore`의 기기 id(폰)가 내 활성 기기면 `bind_device_session`만 부르고 `created: false`. 아니면 RPC. `publicKey`를 받으면 키를 만들지 않고 `keyStore`를 건드리지 않는다. 동시에 불러도 RPC는 한 번이다.
- `signOutDevice`, `setCore`의 오류는 `TarryError`다.
- 새 문구 키(`src/messages.ts`): `e_device_limit_reached`, `e_device_revoked`, `e_quota_exceeded`.

### PC 데이터 층 (Task 6이 만든다)

```ts
// data/ports.ts
CoreStatus.aiEnabled: boolean | null;
CorePort.turnOnAi(): Promise<void>;
CorePort.turnOffAi(): Promise<void>;
export type DeviceRegistration = 'pending' | 'ready' | 'limit' | 'failed';
DevicesState.registration: DeviceRegistration;
DevicesPort.signOutDevice(id: string): Promise<void>;
DevicesPort.retryRegistration(): Promise<void>;
/** transfer ids that neither the server nor this PC has */
StorageState.notFound: readonly string[];
StoragePort.usage(): Promise<StorageUsage>;
// native/bridge.ts
NativeApi.setTrayCoreVisible(visible: boolean): Promise<void>; // Rust command set_tray_core_visible
```

`src/lib/format.ts`에 `export function formatStorageSize(bytes: number): string`을 더한다. 335544320은 `'320MB'`, 1073741824는 `'1GB'`, 1610612736은 `'1.5GB'`.

`useCoreStatus()`, `useDevices()`, `useStorage()`가 위 메서드를 그대로 내보낸다. 모의 클라이언트의 `core: 'none'`은 "이 PC는 Core가 아닌 기기로 등록됨, AI 꺼짐"을 뜻하게 바뀐다.

### 폰 데이터 층 (Task 7이 만든다)

```ts
// data/ports.ts
CoreStatus.aiEnabled: boolean | null;
export type DeviceRegistration = 'pending' | 'ready' | 'limit' | 'failed';
DevicesState.registration: DeviceRegistration;
DevicesPort.ensureRegistered(): Promise<void>; // never rejects; the outcome is in state
DevicesPort.signOutDevice(deviceId: string): Promise<Result>;
StorageState.notFound: readonly string[];
StoragePort.usage(): Promise<Result<StorageUsage>>;
// data/mock.ts
MockOptions.ai?: boolean;            // default true
MockControls.setAiEnabled(on: boolean): void;
```

`src/lib/format.ts`에 PC와 같은 `formatStorageSize`를 더한다.

### 새 문구 키

PC (`apps/pc/src/i18n/ko.ts`, `en.ts`, Task 6이 모두 더한다)
- `nav.notepad`, `nav.storage`
- `settings.nav.ai`, `settings.nav.general`, `settings.ai.title`, `settings.ai.desc`, `settings.general.title`
- `ai.off`, `ai.turnOn`, `ai.turnOff`, `ai.turnOffTitle`, `ai.turnOffBody`, `ai.runsOn` (`{{name}}`), `ai.stepEngine`, `ai.stepRecovery`, `ai.stepFinish`, `ai.installHint`, `ai.recheck`, `ai.keyOptional`, `ai.turnOnFailed`, `ai.turnOffFailed`
- `devices.signOut`, `devices.signOutTitle`, `devices.signOutBody` (`{{name}}`), `devices.signedOut`, `devices.limitTitle`, `devices.limitBody`, `devices.retry`
- `storage.notFound`, `storage.usage` (`{{used}}`, `{{quota}}`), `storage.quotaExceeded`

폰 (`apps/mobile/src/i18n/ko.ts`, `en.ts`, Task 7이 모두 더한다)
- `tabs.archive`, `archive.title`
- `settings.aiHint`, `settings.devicesCount` (`{{count}}`)
- `devices.signOut`, `devices.signOutTitle` (`{{name}}`), `devices.signOutBody`, `devices.signedOut`, `devices.limitTitle`, `devices.limitBody`, `devices.retry`
- `storage.notFound`, `storage.usage` (`{{used}}`, `{{quota}}`), `storage.quotaExceeded`

안 쓰게 된 옛 키는 Task 14와 15가 지운다. 그 전에는 지우지 않는다.

---

## 스펙과 다른 점

1. `register_this_device`는 공개 키를 네 번째 인자로 받는다. 스펙 서명에는 없지만, 채팅과 작업 쓰기에 기기 키가 필요하다.
2. `revoke_device`는 로그인 세션을 끊지 않는다. 그래서 새 함수 `sign_out_device`를 쓰고, 해제된 세션의 재등록을 막는다. `revoke_device`는 옛 앱을 위해 둔다.
3. 용량은 `storage_files` 합계로 재지 않는다. 그 크기는 클라이언트가 쓰는 값이라 믿을 수 없다. R2의 실제 크기를 쓴다. 48시간짜리 채팅 첨부도 머무는 동안은 포함된다.
4. 주인 없는 파일은 `storage_files`만으로 판단하지 않는다. 옛 메모 첨부는 `messages.attachment_transfer_ids`에만 있다. 같은 이유로 보관소에서 지워도 메모가 아직 쓰는 파일이면 blob은 둔다.
5. 자동 받기를 전부 끄면 둘이 깨진다. 위키와 보관소 검색은 Core PC의 로컬 사본을 읽는다. 채팅 첨부는 지금도 48시간 뒤 서버에서 사라진다. 그래서 보관 파일의 자동 받기만 끄고, AI를 켠 Core PC에서는 `~/.tarry/attachments`에만 조용히 받는다. 채팅 첨부는 지금처럼 받는다.
6. 옮기기는 새 id가 아니라 같은 id로 올린다. 용량 예외는 `BACKFILL_BEFORE` 전 파일로 묶는다. 묶지 않으면 지우고 다시 올리는 방법으로 용량을 넘길 수 있다.
7. 옮기기는 `storage_files`만 본다. 48시간이 이미 지난 옛 메모 첨부는 스펙에 없으므로 옮기지 않는다. 이 기기에 사본이 있으면 지금처럼 열린다.
8. `MarkdownText.tsx`와 `markdownStrong.ts`는 가져오지 않는다. main에서는 같은 코드가 `@tarry/a2ui-react`에 있고 `MemoField.tsx`가 이미 쓴다.
9. `refactor/remove-ai`의 `StorageScreen.tsx`와 `archive.tsx`는 옛 메모 파일을 보여주지 않는다. 옮기면서 메모 대화의 메시지를 넘겨 계속 보이게 한다.
10. "대화와 기억 지우기 (지금 있는 기능)"은 절반만 있다. 기간별 대화 지우기(`PeriodDeleteDialog`)는 있지만 기억 전체 지우기는 없다. `releaseThisCore({ deleteMemory })`는 실제 클라이언트에서 값을 쓰지 않는다. 새로 만들지 않고 있는 것만 둔다. 사용자 결정이 필요하다.
11. 런타임도 고쳐야 한다. 지금은 `is_core`가 false가 되면 그 기기 id를 영구 차단하고 로그인까지 끊는다(`apps/runtime/src/device/guard.ts:116-127`). 그대로면 AI를 껐다가 다시 켤 수 없다.
12. 앱의 `+` 버튼으로 넣은 북마크는 지금도 분류되지 않는다. 사이드카는 제목과 그림만 채운다. 분류는 채팅에 붙인 링크만 된다. 바꾸지 않는다. 사이드카의 제목 채우기도 옛 앱을 위해 남긴다. 둘 다 빈 칸만 쓰므로 부딪히지 않는다.
13. 이용약관 문서는 없다(`site.legal.terms`가 `false`). 개인정보처리방침만 고친다.
14. 카메라 권한은 QR용 `expo-camera` 것만 지운다. 사진 첨부용 `expo-image-picker`의 문구는 남긴다.
15. 옛 PC 앱은 만료를 스스로 계산하므로 48시간이 지난 파일을 만료로 표시할 수 있다. 서버에는 파일이 있다. 앱을 업데이트하면 풀린다.

---

## 웨이브

| 웨이브 | 작업 | 먼저 끝나야 하는 것 |
|---|---|---|
| 1 | 1 SQL, 2 릴레이, 3 북마크 함수, 4 공유 패키지, 5 글 | 없음 |
| 2A | 6 PC 데이터, 7 폰 데이터, 8 런타임 | 웨이브 1 |
| 2B | 9 PC 틀, 10 PC 설정, 11 PC 보관소와 메모장, 12 폰 틀, 13 폰 보관소와 메모장 | 웨이브 2A |
| 3 | 14 PC 정리, 15 폰 정리, 그다음 16 전체 확인 | 웨이브 2B. 16은 14와 15 뒤 |

함께 쓰는 파일의 주인은 웨이브마다 하나다.

| 파일 | 1 | 2A | 2B | 3 |
|---|---|---|---|---|
| `packages/shared/src/database.types.ts` | 4 | | | 16 |
| `pnpm-lock.yaml`, `apps/mobile/package.json` | | | 12 | |
| PC `i18n/ko.ts`, `en.ts` | | 6 | | 14 |
| 폰 `i18n/ko.ts`, `en.ts` | | 7 | | 15 |
| 두 앱의 제목 글꼴과 `titleGlyphs.ts` | | 7 | | |
| PC `app/App.tsx` | | | 9 | |
| 폰 `app/_layout.tsx`, `(tabs)/_layout.tsx` | | | 12 | |
| `docs/ARCHITECTURE.md` | 5 | | | |

**웨이브 사이 확인 (진행자):** `pnpm build:packages && pnpm --filter @tarry/relay run build && pnpm typecheck && pnpm test`. 모두 통과해야 다음으로 간다.

---

### Task 1: SQL 기기 등록, Core 전환, 보관 확인, 횟수 제한

**웨이브:** 1. **의존:** 없음. **추천:** Infrastructure Maintainer, Sonnet.

**Files:**
- Create: `supabase/migrations/20270101000001_device_self_registration.sql`, `supabase/migrations/20270101000002_storage_retention.sql`, `supabase/migrations/20270101000003_bookmark_preview_limit.sql`
- Test: `supabase/tests/18_device_self_registration.sql`, `supabase/tests/19_storage_retention.sql`, `supabase/tests/20_bookmark_preview_limit.sql`

**Interfaces:**
- Consumes: `public.devices.session_id`, `public.revoke_device_session(uuid, uuid)` (`20261205000007_edge_functions.sql`).
- Produces: 계약의 SQL 함수 다섯 개.

- [ ] **Step 1: 실패하는 테스트 작성**

형식은 `supabase/tests/03_pairing.sql`을 따른다. 세션은 JWT에 `session_id`를 넣어 흉내 낸다. 세션을 지우는 검사에는 `auth.sessions` 행도 넣는다.

```sql
-- 18: 사용자 a1, 세션 s1
select is((select type || '/' || is_core::text from public.register_this_device('mobile', '내 폰', 'ios', 'pk-1')), 'mobile/false', 'a phone registers itself and is not a core');
select is((select id from public.register_this_device('mobile', '내 폰', 'ios', 'pk-2')), (select id from public.devices where name = '내 폰'), 'the same session gets the same row');
select is((select public_key from public.devices where name = '내 폰'), 'pk-2', 'the key is refreshed');
select is((select count(*)::int from public.devices), 1, 'one row');
select throws_ok($$select public.register_this_device('tv', 'x', 'ios', 'pk')$$, '23514', 'invalid_device_type', 'unknown type');
-- 세션 s2에서 PC를 등록한 뒤
select is((select is_core from public.set_core((select id from public.devices where name = '내 PC'), true)), true, 'a PC becomes the core');
select is((select is_core from public.set_core((select id from public.devices where name = '내 PC'), true)), true, 'turning on twice is fine');
select throws_ok(format($$select public.set_core(%L, true)$$, (select id from public.devices where name = '내 폰')), '23514', 'core_device_must_be_pc', 'a phone cannot be the core');
select throws_ok(format($$select public.set_core(%L, true)$$, (select id from public.devices where name = '둘째 PC')), '23505', 'core_device_exists', 'one core per account');
```

같은 파일에서 더 확인할 것과 기대값:
- `set_core(..., false)` 뒤 활성 Core는 `0`, 기기 행의 `revoked_at`은 `null`.
- 사용자 b2가 a1의 기기로 `set_core`와 `sign_out_device`를 부르면 둘 다 `P0002`, `device_not_found`. a1의 행은 그대로.
- b2가 부른 `register_this_device`는 `user_id`가 b2인 행만 만든다. a1의 행 수는 그대로.
- `anon`은 세 함수를 실행할 수 없다: `has_function_privilege('anon', ..., 'execute')`가 `false`.
- `session_id` 없는 JWT는 `22023`, `no_session_id`.
- 활성 기기 10대에서 새 세션은 `54000`, `device_limit_reached`. 한 대를 로그아웃시키면 성공.
- 이미 12대인 계정의 기존 세션은 자기 행을 돌려받는다. 활성 행은 `12` 그대로.
- `sign_out_device` 뒤 그 행은 `revoked_at is not null`, `push_token is null`, `is_core = false`. `auth.sessions` 행은 `0`. 같은 세션으로 다시 등록하면 `42501`, `device_revoked`.
- 옛 함수 `register_device`, `create_pairing_code`, `claim_pairing_code`가 그대로 성공한다.

`19`: `unreferenced_transfers(array[t1, t2, t3, t4])`. `t1`은 `storage_files`, `t2`는 `messages.attachment_transfer_ids`, `t3`은 어디에도 없음, `t4`는 지운 보관소 행. 결과는 `t3`, `t4`. 빈 배열은 0행. `authenticated`는 실행할 수 없다.

`20`: 30번까지 `0`. 31번째는 `1`에서 `60` 사이. 다른 사용자는 여전히 `0`. 기록을 61초 전으로 옮기면 다시 `0`. `authenticated`는 함수를 실행할 수 없고 표를 읽을 수 없다.

- [ ] **Step 2: 실패 확인**

Run: `supabase start && supabase db reset && supabase test db`
Expected: 18, 19, 20이 `function ... does not exist`로 실패. 01에서 17은 통과.

- [ ] **Step 3: 구현**

계약대로 함수를 만든다. 끝에는 `revoke all ... from public, anon`과 필요한 `grant execute`를 둔다. 서버 전용 둘은 `authenticated`에게서도 뺀다. `messages.attachment_transfer_ids`에 GIN 인덱스를 더한다. 횟수 표는 `public.bookmark_preview_calls (user_id uuid primary key references auth.users on delete cascade, calls timestamptz[] not null default '{}')`이고 RLS를 켜되 정책은 두지 않는다. 횟수 함수는 `clock_timestamp()`를 쓴다.

- [ ] **Step 4: 통과 확인**

Run: `supabase db reset && supabase test db`
Expected: 01에서 20까지 `All tests successful`.

- [ ] **Step 5: 커밋**

```bash
git add supabase/migrations/20270101000001_device_self_registration.sql supabase/migrations/20270101000002_storage_retention.sql supabase/migrations/20270101000003_bookmark_preview_limit.sql supabase/tests/18_device_self_registration.sql supabase/tests/19_storage_retention.sql supabase/tests/20_bookmark_preview_limit.sql
git commit -m "db: self-registered devices, set_core, sign-out, storage references and preview limit"
```

---

### Task 2: 릴레이 계속 보관, 용량, 확인, 다시 올리기

**웨이브:** 1. **의존:** 없음. SQL은 `FakeSupabase`로 흉내 낸다. **추천:** Infrastructure Maintainer, Sonnet.

**Files (이 작업만 `apps/relay/`를 고친다):**
- Create: `apps/relay/src/usage.ts`, `apps/relay/test/retention.test.ts`, `apps/relay/test/quota.test.ts`, `apps/relay/test/backfill.test.ts`
- Modify: `apps/relay/src/{index,files,cleanup,transfer-tracker,protocol,supabase,client,env}.ts`, `apps/relay/wrangler.jsonc`, `apps/relay/test/helpers.ts`, `apps/relay/test/{cleanup,files,client}.test.ts`

**Interfaces:**
- Consumes: RPC `unreferenced_transfers` (`POST /rest/v1/rpc/unreferenced_transfers`, 본문 `{ p_ids }`).
- Produces: 계약의 릴레이 경로, 상수, `RelayClient` 메서드. 안쪽 이름:

```ts
// usage.ts
export async function listUserObjects(env: Env, userId: string): Promise<Map<string, number>>; // transfer id -> bytes, follows the cursor
export async function usedBytes(env: Env, userId: string): Promise<number>;
// supabase.ts, added to Supabase
unreferencedTransfers(ids: string[]): Promise<string[]>;
findStoredTransfer(userId: string, id: string): Promise<{ stored: boolean; transfer: { size: number; created_at: string } | null }>;
// transfer-tracker.ts
export type ExpireOutcome = 'expired' | 'already_finished' | 'missing' | 'retained';
async revive(init: RegisterInit): Promise<RegisterResult>; // replaces finished state; keeps init.uploadedAtMs as createdAt
// env.ts
QUOTA_BYTES?: string; BACKFILL_BEFORE?: string;
```

- [ ] **Step 1: 실패하는 테스트 작성**

`test/retention.test.ts`

```ts
it('keeps a retained file after 49 hours and deletes one that is not retained', async () => {
  // both uploaded by p; `kept` with x-tarry-retain: 1 and referenced in FakeSupabase
  await runCleanup(env, Date.now() + 49 * HOUR);
  expect((await call(`/files/${kept.id}`, { token })).status).toBe(200);
  expect((await call(`/files/${temp.id}`, { token })).status).toBe(410);
});
it('mirrors a far-future expiry for a retained file', async () => {
  expect(kept.expires_at).toBe('9999-12-31T00:00:00.000Z');
  expect(supabase.fileTransfers.get(kept.id)?.expires_at).toBe('9999-12-31T00:00:00.000Z');
});
it('deletes an unreferenced retained file only after 24 hours', async () => {
  // storage row missing: still there at +23 h, 410 at +25 h
});
it('deletes no retained file when the reference lookup fails', async () => {
  supabase.failures.push({ match: 'rpc/unreferenced_transfers', status: 503, remaining: 99 });
  await runCleanup(env, Date.now() + 1000 * HOUR);
  expect((await call(`/files/${kept.id}`, { token })).status).toBe(200);
});
```

더 확인할 것
- 메타데이터에 `retain`이 없는 옛 객체: 트래커가 `retained`라고 답하면 49시간 뒤에도 남는다.
- 옛 상태(48시간 `expiresAt`, `retain: true`)의 알람이 돌면 파일은 남고 미러의 `expires_at`이 먼 날짜로 바뀐다.
- 주인 확인은 한 번에 500개씩. 객체 501개면 RPC가 2번 불린다.

`test/quota.test.ts`. `vitest.config.ts`의 값은 다른 테스트와 함께 쓰므로 바꾸지 않는다. `uploadFile(request, { ...env, QUOTA_BYTES: '1000' }, claims)`처럼 처리 함수를 직접 부른다. `BACKFILL_BEFORE`도 같은 방법으로 준다.
- 600바이트 뒤 500바이트: 507, `{ error: 'quota_exceeded' }`. R2에는 첫 파일만.
- `Content-Length`를 작게 속여도 결과 객체가 한도를 넘으면 507이고 R2에 남지 않는다.
- `storage_files` 크기가 0이어도 결과가 같다.
- `GET /usage`는 `{ used_bytes: 600, quota_bytes: 1000 }`. 다른 계정은 `used_bytes: 0`.
- `DELETE /files/:id` 뒤 `used_bytes`가 `0`이고 다시 올릴 수 있다.

`test/backfill.test.ts`
- `POST /files/exists`는 없는 id만 돌려준다. 남의 파일 id도 `missing`이다. 0개, 1001개, uuid가 아닌 값은 400.
- 없는 파일을 `POST /files/:id`로 올리면 200, 같은 id. 바로 `GET`하면 같은 바이트.
- 이미 있으면 409 `already_exists`. 보관소 행이 없으면 404. 크기가 다르면 409 `size_mismatch`.
- 용량이 찬 계정: `created_at`이 `BACKFILL_BEFORE` 전이면 200, 뒤면 507.
- `file_transfers` 행이 없고 보관소 행만 있으면 용량을 따른다.
- 만료 상태로 남은 트래커(7일 이내)도 되살아난다.

`test/client.test.ts`: `missingFiles`는 id 1500개를 두 번에 나눠 묻는다. `restoreFile`은 `POST /files/<id>`. 507은 `code === 'quota_exceeded'`인 `RelayError`.

- [ ] **Step 2: 실패 확인**

Run: `pnpm --filter @tarry/relay run test`
Expected: 새 테스트가 404나 없는 export로 실패.

- [ ] **Step 3: 구현**

- `files.ts`: `uploadFile`이 먼저 `Content-Length`로 용량을 보고, 저장한 뒤 다시 센다. 넘으면 방금 올린 객체를 지운다. 객체 메타데이터에 `retain: '1' | '0'`을 적는다. 새 `filesExist(request, env, claims)`, `restoreFile(request, env, claims, id)`. `usage.ts`에 `usageResponse(env, claims)`.
- `index.ts`: `/files/exists`를 `/files/:id`보다 먼저 본다. `/usage`를 더한다.
- `transfer-tracker.ts`: `retain` 상태는 만료하지 않고 만료 알람을 걸지 않는다. 미러 재시도 알람은 그대로 둔다.
- `cleanup.ts`: 목록에 `include: ['customMetadata']`. 새 객체는 메타데이터로, 옛 객체는 트래커로 가른다. 주인 확인이 실패하면 그 묶음을 건너뛴다. Supabase 설정이 없으면 주인 확인을 하지 않는다.
- `wrangler.jsonc` `vars`: `"QUOTA_BYTES": "1073741824"`, `"BACKFILL_BEFORE": "2027-01-31T00:00:00Z"`. 배포하는 사람이 배포 시각으로 바꾼다는 주석을 단다.
- `cleanup.test.ts`에서 "보관 파일도 48시간 뒤 지운다"를 전제로 한 기대값을 바꾼다.

- [ ] **Step 4: 통과 확인**

Run: `pnpm --filter @tarry/relay run test && pnpm --filter @tarry/relay run typecheck`
Expected: 모두 통과.

- [ ] **Step 5: 커밋**

```bash
git add apps/relay
git commit -m "relay: keep retained files, enforce a 1 GB quota, and take back missing files"
```

---

### Task 3: 엣지 함수 bookmark-preview

**웨이브:** 1. **의존:** 없음. 횟수 RPC는 주입한 가짜로 시험한다. **추천:** Infrastructure Maintainer, Sonnet. 끝나면 보안 리뷰를 받는다.

**Files:**
- Create: `supabase/functions/bookmark-preview/{index,handler,ssrf,fetch,og}.ts`, `supabase/functions/bookmark-preview/bookmark-preview.test.ts`
- `supabase/config.toml`은 고치지 않는다. 기본값이 JWT 확인이다.

**Interfaces:**
- Consumes: `_shared/http.ts`, `_shared/auth.ts`, `_shared/testing.ts`, RPC `consume_bookmark_preview`. 옮길 원본은 `apps/runtime/src/net/{ssrf,fetch,og}.ts`.
- Produces: 계약의 요청과 응답. 안쪽 이름:

```ts
// fetch.ts
export interface PageResponse { status: number; location: string | null; contentType: string; body: Uint8Array }
/** Connects to `address`, never to a second lookup of the host name. */
export type PageRequest = (url: URL, address: string, opts: { maxBytes: number; signal: AbortSignal }) => Promise<PageResponse>;
export interface SafeFetchDeps { resolve(host: string): Promise<string[]>; request: PageRequest }
export const PREVIEW_TIMEOUT_MS = 5000;
export const PREVIEW_MAX_BYTES = 1_000_000;
export const PREVIEW_MAX_REDIRECTS = 5;
// handler.ts
export interface PreviewDeps extends SafeFetchDeps { authenticate: Authenticate; consume(userId: string): Promise<number>; timeoutMs?: number }
export function createHandler(deps: PreviewDeps): (req: Request) => Promise<Response>;
```

`Authenticate`의 실제 타입 이름은 `_shared/auth.ts`에서 확인해 그대로 쓴다.

- [ ] **Step 1: 연결 방식 먼저 확인**

DNS를 확인한 그 주소로 실제 연결해야 한다. 그냥 `fetch(url)`을 쓰면 확인과 연결 사이에 주소가 바뀔 수 있다. 저장소 밖 임시 폴더에서 `node:https`의 `request`에 `lookup`을 넘겨, 주소를 고정하고 인증서 이름은 원래 호스트로 확인되는지 본다. 로컬 Supabase 엣지 런타임(`supabase functions serve`)에서도 본다.
Expected: 고정한 주소로 연결되고 TLS가 성공한다.
안 되면 `Deno.connect`와 `Deno.startTls`를 같은 방법으로 본다. 둘 다 안 되면 **멈추고 진행자에게 알린다.** 보통 `fetch`로 물러서지 않는다.

- [ ] **Step 2: 실패하는 테스트 작성**

```ts
const BLOCKED = [
  'http://127.0.0.1/', 'http://localhost/', 'http://a.localhost/', 'http://10.0.0.1/', 'http://172.16.0.1/',
  'http://192.168.0.1/', 'http://169.254.169.254/latest/meta-data/', 'http://100.64.0.1/', 'http://0.0.0.0/',
  'http://2130706433/', 'http://0x7f000001/', 'http://0177.0.0.1/', 'http://127.1/',
  'http://[::1]/', 'http://[::]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', 'http://[fc00::1]/',
  'http://[fe80::1]/', 'http://[64:ff9b::7f00:1]/', 'http://[2002:7f00:1::]/',
];
for (const url of BLOCKED) {
  Deno.test(`refuses ${url}`, async () => {
    const { handler, requested } = setup();
    const res = await handler(req('POST', 'http://x/bookmark-preview', { url }));
    assertEquals(res.status, 400);
    assertEquals((await res.json()).error, 'blocked_url');
    assertEquals(requested.length, 0);
  });
}
```

더 확인할 것
- 공개 이름이 `10.0.0.5`로 풀리면 `blocked_url`. 주소 두 개 중 하나만 내부여도 막는다.
- 공개 페이지가 `http://127.0.0.1/`, `http://[::1]/`, 내부로 풀리는 이름으로 넘기면 모두 `blocked_url`이고 두 번째 요청은 나가지 않는다.
- 요청은 확인한 주소로 간다: `requested[0].address === '93.184.216.34'`.
- `ftp://`, `file://`, `javascript:`, 빈 값은 `invalid_url`. `http://user:pw@example.com/`은 `blocked_url`.
- 리디렉션 6번은 200, `reason: 'fetch_failed'`.
- `timeoutMs: 20`에 응답 없는 페이지: 200, `reason: 'timeout'`, 제목 `null`. 본문이 천천히 오는 경우도 같다. 시간은 리디렉션을 합쳐 잰다.
- 1,000,000바이트에서 읽기를 끊고 그 앞의 `og:title`은 돌려준다.
- `og:title`, `og:description`, 상대 경로 `og:image`가 있으면 `{ title: '제목', description: '설명', thumbnail: 'https://example.com/a.png', reason: null }`.
- `consume`이 `17`이면 429, `{ error: 'rate_limited', retry_after_seconds: 17 }`. 페이지 요청은 없다.
- `consume`은 본문의 값이 아니라 `authenticate`가 준 `UID`로 불린다.

- [ ] **Step 3: 실패 확인**

Run: `cd supabase/functions && deno test --no-lock --allow-env --allow-read bookmark-preview`
Expected: 모듈이 없어 실패. `deno`가 없으면 먼저 설치한다. 이 PC에는 지금 없다.

- [ ] **Step 4: 구현**

런타임의 규칙을 `ssrf.ts`, `og.ts`에 옮긴다. `_shared`와 런타임은 고치지 않는다. `index.ts`는 `consume`을 `adminClient()`의 RPC로 잇는다.

- [ ] **Step 5: 통과 확인**

Run: `cd supabase/functions && deno task test && deno task check`
Expected: 기존 테스트와 새 테스트가 모두 통과하고 타입 오류가 없다.

- [ ] **Step 6: 커밋**

```bash
git add supabase/functions/bookmark-preview
git commit -m "functions: bookmark preview with address checks, limits and a per-account rate"
```

---

### Task 4: 공유 패키지와 클라이언트

**웨이브:** 1. **의존:** 없음. 서버는 `fakeSupabase`로 흉내 낸다. **추천:** general-purpose, Sonnet.

**Files (이 작업만 `packages/`를 고친다):**
- Create: `packages/client/src/backfill.ts`, `packages/client/test/unit/backfill.test.ts`
- Modify: `packages/shared/src/{entities,database.types}.ts`, `packages/client/src/{types,devices,storage,bookmarks,files,errors,messages,index}.ts`
- Test: `packages/client/test/unit/{auth-devices,storage,content,misc}.test.ts`, `packages/shared/src/entities-jobs-tokens.test.ts`

**Interfaces:**
- Consumes: 계약의 SQL 이름과 엣지 함수 응답.
- Produces: 계약의 `packages/shared`, `packages/client` 전부. 페어링 함수는 이 작업에서 지우지 않는다. 앱이 아직 쓴다.

- [ ] **Step 1: 실패하는 테스트 작성**

`auth-devices.test.ts`

```ts
it('registers once, then reuses the stored device', async () => {
  const first = await api.ensureRegistered({ type: 'mobile', name: 'iPhone', platform: 'ios' });
  expect(first.created).toBe(true);
  const second = await api.ensureRegistered({ type: 'mobile', name: 'iPhone', platform: 'ios' });
  expect(second).toEqual({ device: first.device, created: false });
  expect(fake.calls.filter((c) => c.kind === 'rpc' && c.name === 'register_this_device')).toHaveLength(1);
});
it.each([
  [undefined, null, null],
  [undefined, true, true],
  [undefined, false, false],
  [[], true, false],
  [[core], false, true],
  [[{ ...core, revoked_at: ts }], true, false],
])('deriveAiEnabled(%j, %j) is %j', (devices, remembered, want) => {
  expect(deriveAiEnabled(devices, remembered)).toBe(want);
});
```

더 확인할 것
- 동시에 두 번 불러도 RPC는 한 번이고 두 결과가 같다.
- 저장된 기기가 남의 계정이라 조회가 비면 새 키로 RPC를 부른다.
- `publicKey: 'pk'`를 주면 `p_public_key`가 `'pk'`이고 `keyStore.setDeviceKey`는 불리지 않는다.
- RPC가 실패하면 예전 키 기록이 돌아온다.
- 서버 메시지 `device_limit_reached`, `device_revoked`가 같은 `TarryError.code`가 된다.
- `setCore('d1', true)`는 `set_core`에 `{ p_device_id: 'd1', p_on: true }`. `signOutDevice('d1')`은 `sign_out_device`.

`storage.test.ts`
- `deleteFile`은 행을 지운 **다음** `relay.remove(transfer_id)`를 부른다.
- 그 id를 가진 메시지가 있으면 `remove`를 부르지 않는다.
- `remove`가 404, 410, 네트워크 오류로 실패해도 `deleteFile`은 성공한다. 행 지우기가 실패하면 `remove`를 부르지 않는다.
- `usage()`는 릴레이 값을 돌려주고, 릴레이에 `usage`가 없으면 `relay_unavailable`.

`backfill.test.ts`: 파일 `a`는 서버에 있음, `b`는 사본 있음, `c`는 사본 없음, `d`는 올리기 실패, `e`는 사본 크기가 `size`와 다름. 결과는 `{ restored: ['b'], notFound: ['c', 'e'], failed: ['d'] }`. `readLocal`은 `a`에 불리지 않는다. 릴레이의 `already_exists`는 `restored`로 친다. 한 번에 하나씩 올린다. 중간에 취소하면 다음 파일로 가지 않는다. 파일이 없으면 `missing`을 부르지 않는다.

`content.test.ts`: `fillPreview`는 빈 칸만 쓴다. 제목이 이미 있으면 patch에 `title`이 없다. 미리보기가 모두 `null`이면 update를 부르지 않고 `null`. 함수가 429여도 예외를 던지지 않고 `null`.

`misc.test.ts`: 릴레이 오류 `{ code: 'quota_exceeded', status: 507 }`는 `files.send`에서 `TarryError('quota_exceeded')`가 되고, `describeError(e, 'ko')`는 `'보관 용량 1GB를 다 썼어요. 파일을 지우면 다시 올릴 수 있어요'`.

`entities-jobs-tokens.test.ts`: `isRetainedTransfer({ expires_at: '9999-12-31T00:00:00.000Z' })`는 `true`, 48시간 뒤는 `false`.

- [ ] **Step 2: 실패 확인**

Run: `pnpm --filter @tarry/client run test && pnpm --filter @tarry/shared run test`
Expected: 없는 함수로 실패.

- [ ] **Step 3: 구현**

계약의 서명대로 만든다. `database.types.ts`에는 새 함수 다섯 개와 새 표를 손으로 더한다. Task 16이 실제 DB에서 만든 것과 비교한다. `storage.ts`, `types.ts`, `files.ts`의 "48시간" 주석을 지금 동작에 맞춘다.

- [ ] **Step 4: 통과 확인**

Run: `pnpm build:packages && pnpm --filter @tarry/shared run test && pnpm --filter @tarry/client run test && pnpm --filter @tarry/client run typecheck`
Expected: 모두 통과.

- [ ] **Step 5: 커밋**

```bash
git add packages/shared packages/client
git commit -m "client: self-registration, set core, kept files, backfill and bookmark preview"
```

---

### Task 5: 홈페이지, README, 스토어 글, 개인정보처리방침

**웨이브:** 1. **의존:** 없음. **추천:** general-purpose, Sonnet.

**Files:**
- Modify: `apps/web/src/content/{copy.ko,copy.en,metadata,jsonld,titleGlyphs}.ts`, `apps/web/src/content/legal/privacy.{ko,en}.mdx`, `README.md`, `docs/README-ko.md`, `docs/store-listing.md`, `docs/ARCHITECTURE.md`
- 제목 글자가 늘면 홈페이지 제목 글꼴 파일도 함께 바뀐다.
- Test: `apps/web/src/content/copy.test.ts`

**Interfaces:** Produces: 글만. 코드 계약은 없다.

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
it('does not promise the old 48-hour or pairing behaviour', () => {
  const bad = strings(copy).filter((s) => /48\s?(시간|hours?)|QR|페어링|pairing/i.test(s.text));
  expect(bad).toEqual([]);
});
it('introduces AI as something you can turn on', () => {
  expect(strings(copy).some((s) => /원하면|optional/i.test(s.text))).toBe(true);
});
it.each(['ko', 'en'])('the %s privacy page says files stay until deleted and previews pass through the server', (lang) => {
  const text = readFileSync(join(LEGAL, `privacy.${lang}.mdx`), 'utf8');
  expect(text).toMatch(lang === 'ko' ? /지울 때까지/ : /until you delete/i);
  expect(text).toMatch(lang === 'ko' ? /미리보기/ : /preview/i);
});
```

- [ ] **Step 2: 실패 확인**

Run: `pnpm --filter @tarry/web run test`
Expected: 새 검사가 지금 문구로 실패.

- [ ] **Step 3: 글 고치기**

- 첫 소개는 "할 일, 일정, 메모, 파일을 한곳에". AI는 "원하면 켜는 기능" 한 단락. PC에 Claude Code나 Codex가 있어야 한다는 말을 넣는다.
- 방침에 적을 사실: 보관소 파일은 지울 때까지 서버에 둔다. 계정을 지우면 함께 지운다. 채팅 첨부는 48시간. 파일은 암호화하지만 키가 계정 정보에 있어 운영자도 못 보는 방식은 아니다. 북마크 주소는 미리보기를 위해 서버를 거친다. AI 처리는 사용자가 켰을 때만 일어난다.
- `docs/ARCHITECTURE.md`: 기기 등록, `set_core`, 보관, 용량, 주인 확인, `bookmark-preview`를 지금 구조로 고친다. 옛 앱을 위해 남긴 서버 함수도 적는다.
- 이용약관은 만들지 않는다.
- README의 그림(`overview-ko.png`)에는 "Core PC 연결" 장면이 있다. 새 그림은 만들지 않고 대체 글만 맞춘다. 보고에 적는다.
- 제목에 새 글자가 있으면 `python3 scripts/build-title-font.py --web-only`를 돌린다.

- [ ] **Step 4: 통과 확인**

Run: `pnpm --filter @tarry/web run test && pnpm --filter @tarry/web run typecheck && pnpm --filter @tarry/web run build`
Expected: 모두 통과. 긴 줄표 검사도 통과.

- [ ] **Step 5: 커밋**

```bash
git add apps/web README.md docs/README-ko.md docs/store-listing.md docs/ARCHITECTURE.md
git commit -m "docs: Tarry without a Core PC, with optional AI"
```

---

### Task 6: PC 데이터 층, 트레이, 새 화면 두 개

**웨이브:** 2A. **의존:** Task 1, 2, 4. **추천:** general-purpose, Sonnet.

**Files:**
- Create: `apps/pc/src/data/live/{deviceRegistration,aiState,backfill}.ts`와 같은 이름의 `.test.ts`, `apps/pc/src/screens/notepad/NotepadScreen.tsx`, `apps/pc/src/screens/storage/StorageScreen.tsx`
- Modify: `apps/pc/src/data/{ports,hooks}.ts`, `apps/pc/src/data/live/{liveClient,services,relay,runtime,localControls}.ts`, `apps/pc/src/data/mock/{client,seed}.ts`, `apps/pc/src/native/bridge.ts`, `apps/pc/src/lib/{format,format.test}.ts`, `apps/pc/src/i18n/{ko,en}.ts`, `apps/pc/src-tauri/src/{tray,commands,lib}.rs`
- Test: `apps/pc/src/data/mock/{client,storage}.test.ts`, `apps/pc/src/data/live/{attachmentCopies,runtime,relay}.test.ts`, `apps/pc/src/native/bridge.test.ts`

**Interfaces:**
- Consumes: `ensureRegistered`, `setCore`, `signOutDevice`, `deriveAiEnabled`, `backfillMissingFiles`, `fillPreview`, `isRetainedTransfer`, `RelayClient.{missingFiles,restoreFile,usage}`.
- Produces: 계약의 PC 데이터 층과 PC 문구 키, 그리고

```ts
// aiState.ts; stored under `tarry.pc.aiEnabled.<userId>`
export function createAiMemory(storage: Pick<Storage, 'getItem' | 'setItem'>): { read(userId: string): boolean | null; write(userId: string, on: boolean): void };
export function createAiSwitch(deps: { deviceId(): string | null; setCore(id: string, on: boolean): Promise<void>; startRuntime(): Promise<void>; stopRuntime(): Promise<void> }): { turnOn(): Promise<void>; turnOff(): Promise<void> };
// services.ts
export function incomingFileAction(t: Pick<FileTransfer, 'expires_at'>, isCoreHere: boolean): 'skip' | 'keep_copy' | 'download';
```

- 옛 포트(`registerThisDevice`, `linkThisDevice`, `createPairingCode`, `forceReleaseCore`, `releaseThisCore`, `revoke`, `requestRestore`)는 남긴다. 화면이 아직 쓴다. Task 14가 지운다.

- [ ] **Step 1: 실패하는 테스트 작성**

`deviceRegistration.test.ts`
- 로그인했고 id가 없으면 등록을 한 번 부르고 id를 저장한다. 상태는 `pending` 다음 `ready`.
- 새 행이면 `tarry.onboarding.inProgress`가 `'1'`. 기존 행이면 그대로.
- 계정을 바꾸면 앞 계정의 id를 넘기지 않는다.
- `device_limit_reached`는 `limit`, 네트워크 오류는 `failed`. `retryRegistration()`이 다시 부른다.
- `device_revoked`와, 읽은 기기 목록에 저장한 id가 없는 경우는 사이드카를 멈추고 로컬 로그아웃한다. 목록을 못 읽은 경우는 로그아웃하지 않는다.

`aiState.test.ts`

```ts
it('turns on in order: server first, then the runtime', async () => {
  await sw.turnOn();
  expect(log).toEqual(['setCore:true', 'start']);
});
it('leaves AI on when the runtime does not start', async () => {
  deps.startRuntime.mockRejectedValue(new Error('boom'));
  await expect(sw.turnOn()).resolves.toBeUndefined();
  expect(deps.setCore).toHaveBeenCalledTimes(1);
});
it('starts the runtime again when turning off fails on the server', async () => {
  deps.setCore.mockRejectedValue(new Error('offline'));
  await expect(sw.turnOff()).rejects.toThrow('offline');
  expect(log).toEqual(['stop', 'start']);
});
```

더 확인할 것: `turnOff`가 성공하면 `['stop', 'setCore:false']`이고 `deleteEngineKey`는 불리지 않는다. 기억한 값은 계정별이다.

`attachmentCopies.test.ts`: `incomingFileAction`은 보관 파일이고 Core가 아니면 `'skip'`, 보관 파일이고 Core면 `'keep_copy'`, 아니면 `'download'`. `keep_copy`는 `saveAttachment`와 `ack`만 부르고 `saveDownload`와 `notify`는 부르지 않는다. 복원 요청에 답하는 기존 검사 셋은 그대로 통과한다. 옛 앱이 물을 수 있다.

`backfill.test.ts`: 계정마다 앱 실행 한 번에 한 번만 돈다. 사본은 `readAttachment(transfer_id)`로 읽는다. 결과의 `notFound`가 `StorageState.notFound`에 들어간다. 릴레이가 404를 답하면(옛 릴레이) 조용히 끝나고 `notFound`는 `[]`.

`runtime.test.ts`: `{ type: 'revoked', reason: 'not_core' }`이면 단계는 `'stopped'`이고 `onRevoked`는 불리지 않는다. `reason: 'revoked_at'`은 지금처럼 `'revoked'`.

`mock/client.test.ts`: `core: 'none'`은 `aiEnabled: false`, `turnOnAi()` 뒤 `true`, `turnOffAi()` 뒤 `false`이고 기기 수는 그대로. `core: 'online'`은 `true`.

`format.test.ts`: `formatStorageSize`는 계약의 세 값을 그대로 돌려준다.

`tray.rs` Rust 테스트: 새 순수 함수 `tray_labels(visible: bool, state: RuntimeState, lang: TrayLang) -> Vec<&'static str>`. `false`면 `Core`로 시작하는 줄이 없고, `true`이고 `Ready`, `Ko`면 `"Core: 온라인"`이 있다.

- [ ] **Step 2: 실패 확인**

Run: `pnpm -C apps/pc exec vitest run src/data src/native src/lib/format.test.ts`
Expected: 새 테스트만 실패.

- [ ] **Step 3: 구현**

- `liveClient.ts`: 로그인 뒤 등록을 부른다. 이름은 지금 등록 화면이 쓰는 기본 이름과 같은 값으로 한다. `turnOnAi`, `turnOffAi`는 `runtimeControllerWithIntent`로 잇는다. 그래야 끄는 중에 자동 시작이 끼어들지 않는다.
- `bookmarks.create`는 저장한 행을 바로 돌려주고, 뒤에서 `fillPreview`를 부른 뒤 목록을 새로 읽는다.
- 첨부를 못 찾은 경우의 글은 보관 파일이면 `storage.notFound`.
- `setTrayCoreVisible`은 `aiEnabled`가 바뀔 때마다 부른다. `null`이면 숨긴다.
- 새 화면 둘은 `git show 1a1ae95:<path>`로 옮긴다. `StorageScreen`은 `kind === 'notes'` 대화의 메시지를 `StorageView`의 `messages`로 넘기고, 지금 `ChatScreen.tsx:181`처럼 `onDeleteMemoFile`을 잇는다.
- 계약의 PC 문구 키를 모두 더한다.

- [ ] **Step 4: 통과 확인**

Run: `pnpm -C apps/pc exec tsc -p tsconfig.json --noEmit && pnpm -C apps/pc exec vitest run && pnpm --filter @tarry/pc run test:rust`
Expected: 모두 통과. 모의 클라이언트의 옛 `registerThisDevice`는 이미 있는 행을 Core로 올리게 해서, 아직 남아 있는 등록 화면의 테스트가 계속 통과하게 한다.

- [ ] **Step 5: 커밋**

```bash
git add apps/pc/src/data apps/pc/src/native apps/pc/src/lib/format.ts apps/pc/src/lib/format.test.ts apps/pc/src/i18n apps/pc/src-tauri/src apps/pc/src/screens/notepad/NotepadScreen.tsx apps/pc/src/screens/storage/StorageScreen.tsx
git commit -m "pc: register on sign-in, switch AI on and off, keep files on the server"
```

---

### Task 7: 폰 데이터 층과 보관함 화면

**웨이브:** 2A. **의존:** Task 1, 2, 4. **추천:** general-purpose, Sonnet.

**Files:**
- Create: `apps/mobile/src/data/{deviceRegistration,aiState}.ts`와 `.test.ts`, `apps/mobile/src/native/backfill.ts`, `apps/mobile/src/native/backfill.test.ts`, `apps/mobile/src/app/(tabs)/archive.tsx`
- Modify: `apps/mobile/src/data/{ports,hooks,clientPorts,mock,runtime}.ts(x)`, `apps/mobile/src/native/{ClientEffects.tsx,fileTransfer.ts,openAttachment.ts,keyStore.ts}`, `apps/mobile/src/lib/format.ts`, `apps/mobile/src/i18n/{ko,en}.ts`
- 제목 글꼴 (스크립트가 두 앱 것을 함께 만든다. 이 웨이브의 주인은 이 작업이다): `apps/mobile/assets/fonts/TarryTitle.ttf`, `apps/mobile/src/theme/titleGlyphs.ts`, `apps/pc/src/assets/fonts/TarryTitle.woff2`, `apps/pc/src/styles/titleGlyphs.ts`
- Test: `apps/mobile/src/data/{mock,clientPorts.local}.test.ts`, `apps/mobile/src/native/{openAttachment.test.tsx,native.test.ts}`, `apps/mobile/src/lib/logic.test.ts`, `apps/mobile/src/theme/titleFont.test.ts`
- 건드리지 않는 것: `native/notificationRouting.ts`, `native/pairing.ts`, `state/app.ts` (Task 12와 15).

**Interfaces:**
- Consumes: Task 6과 같은 공유 함수.
- Produces: 계약의 폰 데이터 층과 폰 문구 키, 그리고

```ts
// backfill.ts: matches `<first 8 chars>-` and the exact size
export function findLocalCopy(file: Pick<StorageFile, 'transfer_id' | 'size'>, received: readonly { uri: string; size: number }[]): string | null;
// ClientEffects.tsx
export function shouldAutoReceive(t: Pick<FileTransfer, 'expires_at' | 'file_name' | 'mime_type'>): boolean;
```

- 옛 포트(`pairWithCode`, `requestForceReleaseCode`, `forceReleaseCore`, `revokeDevice`, `requestRestore`)와 `paired`는 남긴다. Task 15가 지운다.

- [ ] **Step 1: 실패하는 테스트 작성**

- `deviceRegistration.test.ts`: Task 6의 등록 검사와 같은 내용. `ensureRegistered()`는 어떤 경우에도 거절하지 않는다. `type: 'mobile'`이고 이름은 `currentDeviceName()`, 플랫폼은 `currentPlatform()`.
- `aiState.test.ts`: SecureStore 키 `tarry.aiEnabled.<userId>`. 목록을 못 읽고 기억한 값이 `true`면 `true`, 기억이 없으면 `null`.
- `backfill.test.ts`:

```ts
const received = [{ uri: 'file:///Tarry/0a1b2c3d-a.png', size: 10 }, { uri: 'file:///Tarry/0a1b2c3d-b.png', size: 20 }];
expect(findLocalCopy({ transfer_id: '0a1b2c3d-0000-4000-8000-000000000001', size: 20 }, received)).toBe('file:///Tarry/0a1b2c3d-b.png');
expect(findLocalCopy({ transfer_id: '0a1b2c3d-0000-4000-8000-000000000001', size: 30 }, received)).toBeNull();
```

- `shouldAutoReceive`: 보관 파일은 `false`. 48시간짜리 그림은 `true`. 48시간짜리 zip은 `false`.
- `openAttachment.test.tsx`: 먼 만료일의 파일은 내려받는다. 사본도 없고 서버가 410이면 `storage.notFound` 글을 보인다.
- `mock.test.ts`: `ai: false`면 `aiEnabled: false`이고 이 폰은 등록돼 있다. `controls.setAiEnabled(true)` 뒤 `aiEnabled: true`.
- `logic.test.ts`: `formatStorageSize`는 계약의 세 값을 그대로 돌려준다.
- `titleFont.test.ts`의 `KEYS`에 `'archive.title'`을 더한다. 지금 글꼴에는 `함`이 없어 "보관함"이 실패한다.
- 푸시: `thisDeviceId`가 생기면 `updatePushToken`이 한 번 불린다.

- [ ] **Step 2: 실패 확인**

Run: `pnpm -C apps/mobile exec jest src/data src/native src/lib src/theme`
Expected: 새 테스트만 실패.

- [ ] **Step 3: 구현**

- `ClientEffects`가 로그인 뒤, 그리고 앱이 다시 앞으로 올 때 `registration`이 `failed`나 `limit`이면 `ensureRegistered()`를 부른다.
- 이 기기가 로그아웃당한 것을 알면 `deviceIdStore`를 비우고 로컬 로그아웃한다.
- 릴레이 연결(`createRelayFiles`)에 `remove`, `missing`, `restore`, `usage`를 더한다. `restore`도 올리기와 같은 암호화를 거친다.
- 옮기기는 등록이 `ready`가 된 뒤 계정마다 앱 실행 한 번에 한 번 돈다.
- `bookmarks.add`는 행을 바로 돌려주고 뒤에서 `fillPreview`를 부른다.
- `archive.tsx`는 `git show 1a1ae95:'apps/mobile/src/app/(tabs)/archive.tsx'`에서 옮긴다. `StorageView`에 `kind === 'notes'` 대화 id를 `conversationId`로 넘긴다. 아직 없으면 메모장만 보이고 보관소 자리는 로딩이다.
- 계약의 폰 문구 키를 모두 더한 뒤 `python3 scripts/build-title-font.py`로 글꼴을 다시 만든다. `fonttools`와 `brotli`가 필요하다. 바뀐 파일이 위의 글꼴 네 개뿐인지 확인한다. 홈페이지 글꼴이 바뀌면 되돌린다.

- [ ] **Step 4: 통과 확인**

Run: `pnpm --filter @tarry/mobile run typecheck && pnpm --filter @tarry/mobile run test`
Expected: 모두 통과.

- [ ] **Step 5: 커밋**

```bash
git add apps/mobile/src/data apps/mobile/src/native apps/mobile/src/lib apps/mobile/src/theme apps/mobile/assets/fonts apps/pc/src/assets/fonts apps/pc/src/styles/titleGlyphs.ts apps/mobile/src/i18n "apps/mobile/src/app/(tabs)/archive.tsx"
git commit -m "mobile: register on sign-in, know whether AI is on, keep files on the server"
```

---

### Task 8: 런타임이 AI 끄기를 영구 해제로 보지 않기

**웨이브:** 2A. **의존:** 웨이브 1. **추천:** Minimal Change Engineer, Haiku.

**Files:**
- Modify: `apps/runtime/src/device/guard.ts`, `apps/runtime/src/runtime.ts`
- Test: `apps/runtime/test/guard.test.ts`

**Interfaces:**
- Produces: 상태 줄 `{ type: 'revoked', reason: 'not_core', deviceId }`는 그대로 나온다. 이 이유일 때는 표시 파일에 적지 않고, 로그아웃하지 않고, 종료 코드는 `0`이다. Task 6이 이 줄을 `stopped`로 읽는다.

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
it('a demoted device stops but can serve again later', async () => {
  // the row comes back with is_core: false, revoked_at: null
  await guard.tick();
  expect(onRevoked).toHaveBeenCalledWith('not_core');
  expect(await marker.has(DEVICE_ID)).toBe(false);
  expect(sb.auth.signOut).not.toHaveBeenCalled();
});
```

`revoked_at`이 있는 행은 지금처럼 표시를 남기고 로그아웃한다. 부팅 때 `is_core: false`면 종료 코드 `0`. 같은 기기가 다시 `is_core: true`가 되면 부팅이 `previously_revoked`로 막히지 않는다.

- [ ] **Step 2: 실패 확인**

Run: `pnpm -C apps/runtime exec vitest run test/guard.test.ts`
Expected: `marker.has`가 `true`라서 실패.

- [ ] **Step 3: 구현**

`DeviceGuard.revoke(reason: RevokedReason)`에서 `not_core`를 갈라낸다. `runtime.ts`의 `onRevoked`는 이유를 받아 종료 코드를 고른다. 북마크 채우기와 위키 코드는 건드리지 않는다.

- [ ] **Step 4: 통과 확인**

Run: `pnpm --filter @tarry/runtime run test && pnpm --filter @tarry/runtime run typecheck`
Expected: 모두 통과.

- [ ] **Step 5: 커밋**

```bash
git add apps/runtime/src/device/guard.ts apps/runtime/src/runtime.ts apps/runtime/test/guard.test.ts
git commit -m "runtime: turning AI off is not a permanent release"
```

---

### Task 9: PC 틀, 첫 실행, 채팅 화면

**웨이브:** 2B. **의존:** Task 6. **추천:** Frontend Developer, Sonnet.

**Files:**
- Create: `apps/pc/src/app/RequireAi.tsx`, `apps/pc/src/app/app-routes.test.tsx`
- Modify: `apps/pc/src/app/{App,AppShell}.tsx`, `apps/pc/src/screens/onboarding/Onboarding.tsx`, `apps/pc/src/screens/onboarding/steps/{WelcomeStep,ProfileStep}.tsx`, `apps/pc/src/screens/chat/{ChatScreen,ConversationList,ConversationSearch}.tsx`, `apps/pc/src/styles/app.css`
- Delete: `apps/pc/src/screens/onboarding/LinkDeviceScreen.tsx`, `apps/pc/src/screens/onboarding/LinkDevice.test.tsx`, `apps/pc/src/screens/chat/NotesTabs.tsx`
- Test: `apps/pc/src/screens/{auth-onboarding,features,layout,composer-upload,language}.test.tsx`, `apps/pc/src/screens/chat/*.test.tsx`
- 건드리지 않는 것: `steps/{EnginesStep,RecoveryStep}.tsx` (Task 10), `steps/{RegisterStep,PairingStep}.tsx` (Task 14). `Onboarding.tsx`의 `StepProps` export는 남긴다.

**Interfaces:**
- Consumes: `useCoreStatus().aiEnabled`, `NotepadScreen`, `StorageScreen`.
- Produces: 경로 `/notepad`, `/storage`. `RequireAi`: `null`이면 로딩, `false`면 `/todo`.

- [ ] **Step 1: 실패하는 테스트 작성**

```tsx
it('opens on To-do with no chat or memory when AI is off', async () => {
  renderApp({ route: '/', mock: { core: 'none' } });
  expect(await screen.findByRole('heading', { name: 'Todo' })).toBeInTheDocument();
  const nav = within(screen.getByLabelText('주 메뉴'));
  expect(nav.queryByRole('link', { name: '채팅' })).toBeNull();
  expect(nav.queryByRole('link', { name: '기억' })).toBeNull();
});
it('opens on chat when the account already has a Core', async () => {
  renderApp({ route: '/', mock: { core: 'online' } });
  expect(await screen.findByRole('region', { name: '채팅 · 태리' })).toBeInTheDocument();
});
```

`shell.mainMenu`와 `nav.*`의 실제 값은 `ko.ts`에서 확인해 맞춘다.

더 확인할 것
- AI 꺼짐: 메뉴 순서는 할 일, 캘린더, 메모장, 보관소, 북마크, 설정. 켜짐: 맨 앞에 채팅, 북마크와 설정 사이에 기억.
- AI 꺼짐에서 `/chat`, `/chat/abc`, `/memory`는 `/todo`. `runtimeStart`는 불리지 않는다.
- `core: 'offline'`, `'elsewhere'`는 첫 화면이 채팅이다.
- `aiEnabled: null`이면 로딩이 보이고 `/todo`로 가지 않는다.
- `/notepad`, `/storage`는 두 상태 모두에서 열린다.
- 꺼졌을 때 위쪽 이름은 "태리"이고 얼굴은 `dog-03`이다. "내 어시스턴트"는 없다.
- 첫 실행 단계는 환영, 프로필 둘뿐이고, 마치면 `/todo`다. AI가 켜진 계정의 새 PC는 `/chat`.
- 대화 목록과 검색에 보관소(`kind === 'notes'`)가 없다. 그 대화 id로 `/chat/<id>`에 가면 `/storage`로 간다.
- 기기 등록이 `failed`여도 `/todo`가 열린다.

- [ ] **Step 2: 실패 확인**

Run: `pnpm -C apps/pc exec vitest run src/app`
Expected: 실패.

- [ ] **Step 3: 구현**

`RequireCore`, `RequireUnlinked`, `/link`를 없애고 온보딩 여부만 본다. `useOpenScreen`의 알려진 화면에 `notepad`, `storage`를 더한다. 로그인 전 가던 주소로 돌아가는 동작은 그대로 둔다. 메모장과 보관소에 있던 채팅 화면 테스트는 새 경로로 옮기고 지우지 않는다.

- [ ] **Step 4: 통과 확인**

Run: `pnpm -C apps/pc exec vitest run src/app src/screens/auth-onboarding.test.tsx src/screens/features.test.tsx src/screens/layout.test.tsx src/screens/composer-upload.test.tsx src/screens/language.test.tsx src/screens/chat`
Expected: 모두 통과.

- [ ] **Step 5: 커밋**

```bash
git add apps/pc/src/app apps/pc/src/screens/onboarding/Onboarding.tsx apps/pc/src/screens/onboarding/LinkDeviceScreen.tsx apps/pc/src/screens/onboarding/LinkDevice.test.tsx apps/pc/src/screens/onboarding/steps/WelcomeStep.tsx apps/pc/src/screens/onboarding/steps/ProfileStep.tsx apps/pc/src/screens/chat apps/pc/src/screens/*.test.tsx apps/pc/src/styles/app.css
git commit -m "pc: open without a Core, show chat and memory only when AI is on"
```

`settings*.test.tsx`는 Task 10의 것이다. 섞였으면 `git reset -- <path>`로 뺀다.

---

### Task 10: PC 설정과 AI 켜기, 끄기

**웨이브:** 2B. **의존:** Task 6, 8. **추천:** Frontend Developer, Sonnet.

**Files:**
- Create: `apps/pc/src/screens/settings/{AiSection,TurnOnAiDialog,GeneralSection}.tsx`, `apps/pc/src/screens/settings/ai.test.tsx`
- Modify: `apps/pc/src/screens/settings/{SettingsScreen,DevicesSection,CoreSection}.tsx`, `apps/pc/src/screens/onboarding/steps/{EnginesStep,RecoveryStep}.tsx`, `apps/pc/src/components/EngineKeyField.tsx`
- Test: `apps/pc/src/screens/{settings,settings-gmail}.test.tsx`

**Interfaces:**
- Consumes: `turnOnAi`, `turnOffAi`, `signOutDevice`, `retryRegistration`, `registration`, `storage.usage`, `NativeApi.detectEngines`, `recovery*`.
- Produces: `export function TurnOnAiDialog(props: { open: boolean; onClose(): void })`. 마치면 `/chat`으로 간다.

- [ ] **Step 1: 실패하는 테스트 작성**

`ai.test.tsx`
- 꺼진 계정의 설정에는 `s-ai`, `s-profile`, `s-devices`, `s-gcal`, `s-general`이 있다. `s-engine`, `s-core`, `s-skills`, `s-gmail`, `s-keys`, `s-folders`, `s-history`는 없다. 알림, 모양, 언어, 버전, 후원, 계정은 그대로 있다.
- 켜기 순서: 엔진 고르기, 키 저장, 복구 키 확인, "켜기". 마치면 `turnOnAi`가 한 번 불리고 화면은 채팅이다. 그 전에는 불리지 않는다.
- 깔린 엔진이 없으면 설치 방법과 "다시 확인"이 보이고 다음으로 갈 수 없다. "다시 확인"은 `detectEngines`를 다시 부른다.
- 엔진에 로그인돼 있으면 키 없이 다음으로 갈 수 있다.
- 중간에 닫으면 `recoveryDiscard`가 불리고 `turnOnAi`는 불리지 않는다.
- `turnOnAi`가 `core_device_exists`로 실패하면 대화상자에 이유가 남고 이동하지 않는다.
- 끄기: 확인 뒤 `turnOffAi`가 한 번. 키는 그대로다(`engineKeyExists`가 `true`). 실패하면 `ai.turnOffFailed` 글이 뜨고 AI는 켜진 채다.
- `core: 'elsewhere'`: `AI는 사무실 Windows PC에서 돌고 있어요`만 보이고 켜기와 끄기 버튼이 없다.
- 자동 실행 스위치는 `s-general`에 있고 `core: 'none'`에서도 `setAutostart(true)`를 부른다. `CoreSection`에는 없다.
- 기기 목록에 Core 배지, 기기 추가, 강제 해제가 없다. 다른 기기의 "로그아웃시키기"는 확인 뒤 `signOutDevice(id)`를 부른다. 이 기기의 버튼은 `signOutDevice` 뒤 로그인 화면으로 간다.
- `registration: 'limit'`이면 `devices.limitTitle`과 "다시 시도"가 보인다.
- `usage`가 `{ usedBytes: 335544320, quotaBytes: 1073741824 }`이면 `사용 중 320MB / 1GB`. 실패하면 줄을 숨긴다.
- AI가 꺼졌을 때 Google 연결은 캘린더만 요청하고 Gmail 창을 열지 않는다.

- [ ] **Step 2: 실패 확인**

Run: `pnpm -C apps/pc exec vitest run src/screens/settings/ai.test.tsx`
Expected: 실패.

- [ ] **Step 3: 구현**

`EnginesStep`과 `RecoveryStep`을 대화상자에서 다시 쓴다. `EngineKeyField`는 돌고 있는 사이드카만 다시 켜는 지금 동작을 유지한다. "키 지우기"와 기간별 대화 지우기는 그대로 둔다. 기억 전체 지우기는 만들지 않는다. AI가 켜졌고 이 PC가 Core가 아니면 `s-engine` 대신 `ai.runsOn`만 보인다.

- [ ] **Step 4: 통과 확인**

Run: `pnpm -C apps/pc exec vitest run src/screens/settings src/screens/settings.test.tsx src/screens/settings-gmail.test.tsx`
Expected: 모두 통과.

- [ ] **Step 5: 커밋**

```bash
git add apps/pc/src/screens/settings apps/pc/src/screens/settings.test.tsx apps/pc/src/screens/settings-gmail.test.tsx apps/pc/src/screens/onboarding/steps/EnginesStep.tsx apps/pc/src/screens/onboarding/steps/RecoveryStep.tsx apps/pc/src/components/EngineKeyField.tsx
git commit -m "pc: turn AI on and off in settings"
```

---

### Task 11: PC 보관소와 메모장

**웨이브:** 2B. **의존:** Task 6. **추천:** Frontend Developer, Sonnet.

**Files (이 작업만 아래 두 폴더를 고친다):**
- Modify: `apps/pc/src/screens/storage/{StorageView,StorageTiles,StorageDialogs,FilePreview,StorageScreen}.tsx`, `apps/pc/src/screens/storage/storageLogic.ts`, `apps/pc/src/screens/notepad/{NotepadView,NotepadScreen}.tsx`, `apps/pc/src/screens/notepad/noteImages.ts`
- Test: `apps/pc/src/screens/storage/{StorageView,FilePreview}.test.tsx`, `apps/pc/src/screens/notepad/{NotepadView.test.tsx,noteImages.test.ts}`

**Interfaces:**
- Consumes: `StorageState.notFound`, `useCoreStatus().aiEnabled`.
- Produces: `StorageView`의 props(`messages`, `dropTarget`, `onDeleteMemoFile`)는 바뀌지 않는다.

- [ ] **Step 1: 실패하는 테스트 작성**

- 3일 전에 올린 보관소 파일이 만료로 보이지 않고, 누르면 `fetchAttachment`가 불린다.
- `notFound`에 든 파일은 `파일을 찾을 수 없어요`로 보이고 목록에서 지울 수 있다. 열어도 `requestRestore`는 불리지 않는다.
- 옛 메모 첨부의 만료 표시는 지금처럼 `file_transfers.expires_at`을 따른다.
- 올리기가 `quota_exceeded`로 실패하면 `storage.quotaExceeded` 글이 보이고 행이 생기지 않는다.
- 도움말에 48시간, Core PC, 복원이 없다.
- 메모장 그림: 로컬 사본이 없으면 서버에서 한 번 받는다. 실패하면 바로 못 찾음 그림을 보이고 20초를 기다리지 않는다.
- `NoteChat`은 `core: 'none'`에서 없고 `core: 'online'`에서 있다. 메모가 없는 화면과 있는 화면 둘 다 확인한다.

- [ ] **Step 2: 실패 확인**

Run: `pnpm -C apps/pc exec vitest run src/screens/storage src/screens/notepad`
Expected: 새 검사가 실패.

- [ ] **Step 3: 구현**

`storageLogic.ts`에서 `storageFileExpiresAt`을 쓰지 않는다. 복원 코드와 대기 상수를 지운다. `noteImages.ts`의 옵션 `restoreMs`, `arriveMs`도 지운다. "복원 요청" 기존 테스트는 "만료 없음" 테스트로 바꾼다.

- [ ] **Step 4: 통과 확인**

Run: `pnpm -C apps/pc exec vitest run src/screens/storage src/screens/notepad`
Expected: 모두 통과.

- [ ] **Step 5: 커밋**

```bash
git add apps/pc/src/screens/storage apps/pc/src/screens/notepad
git commit -m "pc: storage files no longer expire, note chat only with AI"
```

---

### Task 12: 폰 탭, 설정, 기기, 채팅 화면

**웨이브:** 2B. **의존:** Task 7. **추천:** Frontend Developer, Sonnet.

**Files:**
- Create: `apps/mobile/src/features/chat/ChatTab.tsx`, `apps/mobile/src/tabs.test.tsx`
- Modify: `apps/mobile/src/app/_layout.tsx`, `apps/mobile/src/app/(tabs)/{_layout,index,settings}.tsx`, `apps/mobile/src/app/{devices,memory,conversations}.tsx`, `apps/mobile/src/ui/TabIcon.tsx`, `apps/mobile/src/state/app.ts`, `apps/mobile/src/native/notificationRouting.ts`, `apps/mobile/app.json`, `apps/mobile/package.json`, `apps/mobile/jest.setup.ts`, `pnpm-lock.yaml`
- Delete: `apps/mobile/src/app/{pair,force-release}.tsx`. `ui/CodeInput.tsx`는 이메일 코드 로그인(`(auth)/otp.tsx`)이 쓰므로 남긴다.
- Test: `apps/mobile/src/{screens,conversationsDrawer,secureCard}.test.tsx`, `apps/mobile/src/chat*.test.tsx`, `apps/mobile/src/native/native.test.ts`

**Interfaces:**
- Consumes: `useCoreStatus().aiEnabled`, `signOutDevice`, `registration`, `StoragePort.usage`, `formatStorageSize`, `(tabs)/archive.tsx`.
- Produces: `export function routeForNotificationData(data: unknown, aiEnabled: boolean): Href`, `useNotificationRouting(enabled: boolean, aiEnabled: boolean | null): void`.

- [ ] **Step 1: 실패하는 테스트 작성**

`tabs.test.tsx`
- AI 꺼짐: 탭은 순서대로 `tab-todo`, `tab-bookmark`, `tab-calendar`, `tab-archive`, `tab-settings`. `tab-index`는 없다.
- AI 켜짐: 맨 앞에 `tab-index`가 있고 모두 여섯이다.
- 꺼진 상태에서 `controls.setAiEnabled(true)` 뒤 `tab-index`가 나타난다. 다시 끄면 사라진다.
- 꺼졌을 때 `/`는 `/todo`로 간다. `ensureConversation`은 불리지 않는다.
- `aiEnabled`가 `null`이면 `/`는 빈 화면이고 어디로도 가지 않는다.
- 로그인 직후 `/pair`로 가지 않는다.

`native.test.ts`

```ts
expect(routeForNotificationData({}, false)).toBe('/todo');
expect(routeForNotificationData({}, true)).toBe('/');
expect(routeForNotificationData({ target_type: 'todo', target_id: 't1' }, false)).toEqual({ pathname: '/todo', params: { highlight: 't1' } });
```

`aiEnabled`가 `null`일 때 온 알림은 값이 정해진 뒤 한 번만 처리한다.

`screens.test.tsx`
- 꺼졌을 때 설정에 `open-engine`, `open-memory`, 스킬 목록이 없고 `AI 어시스턴트는 PC 앱에서 켤 수 있어요`가 있다. 켜지면 반대다.
- 기기 줄은 `settings.devicesCount`를 보인다.
- `usage`가 320MB면 설정에 `사용 중 320MB / 1GB`가 보인다. 실패하면 줄이 없다.
- 기기 화면에 Core 배지와 강제 해제가 없다. 다른 기기를 로그아웃시키면 `signOutDevice`가 불린다. 이 폰의 줄도 로그아웃할 수 있다.
- `registration: 'limit'`이면 안내와 "다시 시도"가 보인다.
- 꺼졌을 때 `/memory`와 `/conversations`는 `/todo`로 간다.
- 채팅 화면과 대화 목록에 보관소가 없다.

- [ ] **Step 2: 실패 확인**

Run: `pnpm -C apps/mobile exec jest src/tabs.test.tsx src/native/native.test.ts`
Expected: 실패.

- [ ] **Step 3: 구현**

- 지금 `(tabs)/index.tsx`의 채팅을 `ChatTab`으로 옮기고, `index.tsx`는 상태에 따라 고르기만 한다. 그래야 꺼졌을 때 대화가 만들어지지 않는다.
- 채팅 탭은 `href: null`로 숨긴다. 보관소 쓸어넘기기와 메모장, 보관소 탭은 채팅에서 뺀다.
- `TabIcon`에 `archive` 그림을 더한다. 원본은 `git show 1a1ae95:apps/mobile/src/ui/TabIcon.tsx`.
- `pairingSkipped`, `skipPairing`, `showChatFromTab`을 쓰지 않게 하고 지운다.
- `app.json`에서 `expo-camera` 항목만 지운다. `expo-image-picker`의 `cameraPermission`은 남긴다. `pnpm --filter @tarry/mobile remove expo-camera`로 잠금 파일을 맞춘다.

- [ ] **Step 4: 통과 확인**

Run: `pnpm -C apps/mobile exec jest src/tabs.test.tsx src/screens.test.tsx src/conversationsDrawer.test.tsx src/secureCard.test.tsx src/native "src/chat.*test.tsx"`
Expected: 모두 통과.
Run: `grep -rn "expo-camera" apps/mobile --include='*.ts' --include='*.tsx' --include='*.json' --exclude-dir=node_modules`
Expected: 결과 없음.

- [ ] **Step 5: 커밋**

```bash
git add apps/mobile/src/app apps/mobile/src/features/chat apps/mobile/src/ui apps/mobile/src/state apps/mobile/src/native/notificationRouting.ts apps/mobile/src/native/native.test.ts apps/mobile/src/tabs.test.tsx apps/mobile/src/screens.test.tsx apps/mobile/src/conversationsDrawer.test.tsx apps/mobile/src/secureCard.test.tsx apps/mobile/src/chat*.test.tsx apps/mobile/app.json apps/mobile/package.json apps/mobile/jest.setup.ts pnpm-lock.yaml
git commit -m "mobile: chat tab only with AI, an archive tab, no pairing"
```

`(tabs)/archive.tsx`는 Task 13의 것이다. 섞였으면 `git reset -- <path>`로 뺀다.

---

### Task 13: 폰 보관소와 메모장

**웨이브:** 2B. **의존:** Task 7. **추천:** Frontend Developer, Sonnet.

**Files:**
- Modify: `apps/mobile/src/app/(tabs)/archive.tsx`, `apps/mobile/src/features/storage/{StorageView,StorageRow,FilePreview}.tsx`, `apps/mobile/src/features/notepad/{NotepadView.tsx,noteImages.ts,useNoteImages.ts}`
- Delete: `apps/mobile/src/features/storage/{restoreWait.ts,restoreWait.test.ts}`
- Test: `apps/mobile/src/{storage,notepad}.test.tsx`, `apps/mobile/src/features/notepad/noteImages.test.ts`

**Interfaces:**
- Consumes: `StorageState.notFound`, `useCoreStatus().aiEnabled`.
- Produces: `StorageView` props `{ conversationId: string; active?: boolean }`는 그대로다.

- [ ] **Step 1: 실패하는 테스트 작성**

- `archive-screen`에서 `archive-tab-notepad`와 `archive-tab-storage`로 오간다. `ai: false`에서도 열린다.
- 보관소 탭에 옛 메모 파일이 계속 보인다.
- 3일 전 파일을 누르면 바로 내려받는다. `requestRestore`는 불리지 않고 "복원 중" 글이 없다.
- `notFound`에 든 파일은 `파일을 찾을 수 없어요`로 보이고 지울 수 있다.
- 용량을 넘는 올리기는 `storage.quotaExceeded`. 행이 생기지 않는다.
- 메모장 그림: 사본이 없으면 한 번 받고, 실패하면 바로 못 찾음 표시다.
- `NoteChat`은 `ai: false`에서 없고 `ai: true`에서 있다.

채팅 탭을 거쳐 메모장이나 보관소로 가던 기존 테스트는 `archive.tsx`를 그리도록 바꾼다.

- [ ] **Step 2: 실패 확인**

Run: `pnpm -C apps/mobile exec jest src/storage.test.tsx src/notepad.test.tsx src/features/notepad`
Expected: 새 검사가 실패.

- [ ] **Step 3: 구현**

복원 대기 코드를 지운다. `NotepadView`의 `onEditingChange`는 아직 지우지 않는다. 같은 웨이브의 Task 12가 쓰는 곳을 없애고, Task 15가 지운다. 키보드가 올라와도 메모 편집기가 가려지지 않게 `archive.tsx`의 `KeyboardAvoidingView`를 지킨다.

- [ ] **Step 4: 통과 확인**

Run: `pnpm -C apps/mobile exec jest src/storage.test.tsx src/notepad.test.tsx src/features`
Expected: 모두 통과.

- [ ] **Step 5: 커밋**

```bash
git add "apps/mobile/src/app/(tabs)/archive.tsx" apps/mobile/src/features/storage apps/mobile/src/features/notepad apps/mobile/src/storage.test.tsx apps/mobile/src/notepad.test.tsx
git commit -m "mobile: storage files no longer expire, note chat only with AI"
```

---

### Task 14: PC에 남은 페어링과 복원 코드 지우기

**웨이브:** 3. **의존:** Task 9, 10, 11. Task 15와 병렬. **추천:** Minimal Change Engineer, Haiku.

**Files:**
- Modify: `apps/pc/src/data/{ports,hooks}.ts`, `apps/pc/src/data/live/{liveClient,localControls}.ts`, `apps/pc/src/data/mock/{client,client.test,storage.test}.ts`, `apps/pc/src/i18n/{ko,en}.ts`
- Delete: `apps/pc/src/screens/onboarding/steps/{RegisterStep.tsx,PairingStep.tsx,PairingStep.test.tsx}`

**Interfaces:**
- 지우는 것: `CorePort.registerThisDevice`, `linkThisDevice`, `createPairingCode`. `DevicesPort.revoke`, `forceReleaseCore`, `releaseThisCore`. `StoragePort.requestRestore`. 모의 `core: 'unlinked'`.
- 남기는 것: `answerRestoreRequests`. 옛 폰 앱이 복원을 부탁할 수 있다. `auth.requestReauthCode`와 `ReauthProof`는 강제 해제만 쓰므로 함께 지운다.

- [ ] **Step 1: 남은 곳 찾기**

Run: `grep -rnE "registerThisDevice|linkThisDevice|createPairingCode|forceReleaseCore|releaseThisCore|requestRestore|requestReauthCode|PairingPanel|'unlinked'" apps/pc/src`
Expected: 위 파일에서만 나온다. 다른 곳에 있으면 먼저 진행자에게 알린다.

- [ ] **Step 2: 지우기**

이름과 그 이름만 시험하던 테스트를 지운다. 안 쓰는 `pairing.*`, `link.*`, `devices.force*`, `devices.release*`, `devices.stuck*`, `storage.restore*`, `onboarding`의 등록과 연결 단계 키를 두 언어에서 함께 지운다. `MemoryStatus`와 복구 키의 `recovery.restore`는 다른 기능이므로 남긴다.

- [ ] **Step 3: 확인**

Run: `pnpm -C apps/pc exec tsc -p tsconfig.json --noEmit && pnpm -C apps/pc exec vitest run`
Expected: 모두 통과. Step 1의 grep은 결과가 없다.

- [ ] **Step 4: 커밋**

```bash
git add apps/pc/src
git commit -m "pc: remove pairing, force release and restore requests"
```

---

### Task 15: 폰에 남은 페어링과 복원 코드 지우기

**웨이브:** 3. **의존:** Task 12, 13. Task 14와 병렬. **추천:** Minimal Change Engineer, Haiku.

**Files:**
- Modify: `apps/mobile/src/data/{ports,hooks,clientPorts,mock}.ts`, `apps/mobile/src/data/{mock,clientPorts.local}.test.ts`, `apps/mobile/src/native/{pairing,keyStore}.ts`, `apps/mobile/src/native/native.test.ts`, `apps/mobile/src/features/notepad/NotepadView.tsx`, `apps/mobile/src/theme/titleFont.test.ts` (`force.title` 줄), `apps/mobile/src/i18n/{ko,en}.ts`

**Interfaces:**
- 지우는 것: `pairWithCode`, `requestForceReleaseCode`, `forceReleaseCore`, `revokeDevice`, `requestRestore`, `paired`, `parsePairingPayload`, `MockOptions.paired`, `NotepadView`의 `onEditingChange`.
- 남기는 것: `currentPlatform`, `currentDeviceName`, `normalizeCodeInput` (이메일 코드 로그인이 쓴다).

- [ ] **Step 1: 남은 곳 찾기**

Run: `grep -rnE "pairWithCode|ForceRelease|forceReleaseCore|revokeDevice|requestRestore|parsePairing|onEditingChange|\bpaired\b|skipPairing" apps/mobile/src`
Expected: 위 파일에서만 나온다.

- [ ] **Step 2: 지우기**

안 쓰는 `pair.*`, `force.*`, `devices.revoke*`, `devices.force*`, `devices.noCore`, `storage.restore*` 키를 두 언어에서 함께 지운다.

- [ ] **Step 3: 확인**

Run: `pnpm --filter @tarry/mobile run typecheck && pnpm --filter @tarry/mobile run test`
Expected: 모두 통과. Step 1의 grep은 결과가 없다.

- [ ] **Step 4: 커밋**

```bash
git add apps/mobile/src
git commit -m "mobile: remove pairing, force release and restore requests"
```

---

### Task 16: 클라이언트 정리와 전체 확인

**웨이브:** 3. **의존:** Task 14, 15. 혼자 돈다. **추천:** general-purpose, Sonnet.

**Files:**
- Modify: `packages/client/src/{devices,storage,errors,messages,index}.ts`, `packages/client/src/react/{use-devices,index}.ts`, `packages/client/test/unit/{auth-devices,storage}.test.ts`, `packages/client/test/react/hooks.test.tsx`, `packages/client/test/integration/local-stack.test.ts`, `packages/shared/src/{entities,database.types}.ts`

**Interfaces:**
- 지우는 것: `registerCore`, `createPairingCode`, `claimPairingCode`, `forceReleaseCore`, `revoke`, `pairingUri`, `parsePairingInput`, 이것을 쓰는 React 훅, `storageFileExpiresAt`, `RELAY_FILE_TTL_MS`.
- 남기는 것: `StorageApi.completeRestore` (PC가 옛 폰의 부탁에 답할 때 쓴다). `requestRestore`는 지운다. 서버 함수와 표의 타입은 남긴다.

- [ ] **Step 1: 통합 테스트를 새 흐름으로 바꾸기**

`local-stack.test.ts`에서 아래를 순서대로 확인한다.
- 새 계정의 폰이 `ensureRegistered`로 등록된다. Core는 없다: `deriveAiEnabled(await devices.list(), null)`이 `false`.
- 두 번째 세션의 PC가 등록하고 `setCore(pc.id, true)`. 폰에서 읽은 값이 `true`. 서명한 작업 쓰기가 성공한다.
- `setCore(pc.id, false)` 뒤 `false`. PC 기기는 목록에 남아 있다.
- `signOutDevice(phone.id)` 뒤 폰 세션의 `ensureRegistered`는 `device_revoked`이거나 `not_authenticated`.
- 옛 흐름: RPC `register_device`, `create_pairing_code`, `claim_pairing_code`를 직접 불러 여전히 성공한다.

- [ ] **Step 2: 지우고 DB 타입 맞추기**

Run: `supabase db reset && supabase gen types typescript --local > packages/shared/src/database.types.ts && git diff --stat packages/shared/src/database.types.ts`
Expected: 차이는 정렬과 Task 4가 손으로 쓴 부분의 교정뿐이다. 이름이나 타입이 다르면 계약과 비교해 원인을 고친다.

- [ ] **Step 3: 전체 확인**

Run: `pnpm install --frozen-lockfile && pnpm build:packages && pnpm --filter @tarry/relay run build && pnpm typecheck && pnpm test`
Expected: 모두 통과.
Run: `supabase test db && (cd supabase/functions && deno task test && deno task check) && pnpm --filter @tarry/pc run test:rust`
Expected: 모두 통과.
Run: `git diff --name-status main...HEAD -- supabase/migrations`
Expected: `A`로 시작하는 줄 셋뿐. `M`과 `D`가 없다.
Run: `git diff main...HEAD -- supabase/functions ':!supabase/functions/bookmark-preview'`
Expected: 결과 없음.

- [ ] **Step 4: 커밋**

```bash
git add packages/client packages/shared
git commit -m "client: drop the pairing API the apps no longer use"
```

- [ ] **Step 5: 눈으로 확인**

폰은 시뮬레이터의 모의 모드로, PC는 모의 모드로 본다.
- AI 꺼짐과 켜짐에서 PC 옆 메뉴, 설정, 메모장, 보관소.
- 폰의 탭 다섯 개와 여섯 개, 보관함의 키보드, 설정의 안내 줄.
- 한국어와 영어 둘 다.

로컬 Supabase와 `wrangler dev`로 본다.
- 새 계정, 폰만으로 파일 올리기와 메모장 그림 넣기. PC에서 같은 파일 열기.
- PC에서 AI 켜기, 폰에 채팅 탭 생김, 대화 한 번, AI 끄기, 탭 사라짐, 다시 켜기.

실제 기기의 푸시 알림은 시뮬레이터로 확인할 수 없다. 못 본 것은 보고에 적는다.

- [ ] **Step 6: 배포하는 사람에게 넘길 것 적기**

이 계획은 배포하지 않는다. 보고에 아래를 적는다.
1. 순서: 마이그레이션, `bookmark-preview`, 릴레이, 앱. 거꾸로 하면 새 앱의 등록이 실패한다.
2. 릴레이 배포 직전에 `BACKFILL_BEFORE`를 그 시각으로 바꾼다.
3. R2 요금을 배포 전에 다시 확인한다.
4. 개인정보처리방침은 릴레이 배포와 같은 날 올린다.
5. 폰 빌드 전에 `expo prebuild`로 `ios` 폴더를 새로 만든다.
