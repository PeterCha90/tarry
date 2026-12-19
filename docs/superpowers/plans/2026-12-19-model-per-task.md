# 상황별 모델 선택 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Claude Code와 Codex에서 대화, 위키 정리, 가벼운 작업의 모델을 사용자가 고르고, 모델 목록은 하루 최대 두 번 자동 갱신하며, 사라진 모델은 기본 모델로 대신 실행하고 알린다.

**Architecture:** 런타임(`apps/runtime`)이 모델 결정, 목록 수집(엔진에게 직접 물음), 실패 분류와 대체 실행을 맡는다. PC(`apps/pc`)는 설정 값을 런타임 설정으로 옮기고, 런타임이 내보내는 상태 줄과 제어 동작으로 목록과 경고를 받아 설정 화면에 그린다. 두 앱이 함께 쓰는 타입은 `packages/shared`에 둔다.

**Tech Stack:** TypeScript, Node, zod, vitest, React (Tauri 웹뷰), `@anthropic-ai/claude-agent-sdk` 0.3.337, `codex` CLI.

**Spec:** `docs/superpowers/specs/2026-12-19-model-per-task-design.md`

## Global Constraints

- 아무것도 고르지 않은 사용자의 동작은 바뀌지 않는다: Claude 위키 `sonnet`, 가벼운 작업 `haiku`, Codex 백그라운드는 대화 모델.
- 목록 갱신 간격은 12시간 (`MODEL_REFRESH_MS = 12 * 60 * 60 * 1000`). 런타임 시작 때와 실행 중 12시간마다.
- 목록 수집은 토큰을 쓰지 않는다. Task 0에서 쓴다고 나오면 멈추고 사용자에게 알린다.
- Ollama, 모바일 앱, 상황별 Thinking은 건드리지 않는다.
- 사라진 모델의 저장값은 자동으로 바꾸지 않는다.
- 사용자에게 보이는 문구는 한국어와 영어 둘 다 (`apps/runtime/src/i18n.ts`, `apps/pc/src/i18n/ko.ts`, `en.ts`). 한국어는 해요체.
- 소스 주석은 영어, 왜 그런지만 짧게.
- 테스트 실행: `pnpm -C apps/runtime exec vitest run test/<file>`, `pnpm -C apps/pc exec vitest run <path>`. 끝에는 `pnpm typecheck`.

## Review Focus

1. 엔진은 설치됐지만 목록 수집이 실패 (로그아웃, 키 없음, 네트워크 없음): 설정 화면은 고정 목록으로 그대로 쓸 수 있고 오류 토스트가 뜨지 않는다. → Task 3, Task 6
2. `model-catalog.json`이 깨진 JSON: 빈 목록으로 보고 다시 수집한다. 런타임 시작이 실패하지 않는다. → Task 3
3. 저장값이 별칭(`sonnet`)이고 목록에는 전체 이름만 있을 때: "목록에 없는 모델" 경고가 잘못 뜨지 않는다. → Task 6
4. "model"이라는 단어가 있지만 사라진 것이 아닌 오류 (`model is overloaded`, rate limit): `model_unavailable`로 분류하지 않는다. → Task 2
5. 세션 재개 중에 모델이 사라짐: 대체 실행은 세션을 유지한 채 한 번만 하고, `resume_failed` 재시도와 겹쳐도 엔진 실행은 최대 세 번이다. → Task 2

---

### Task 0: 사실 확인 (토큰 사용량, 오류 문구)

코드를 남기지 않는 확인 작업. 결과는 스펙 파일 끝에 "확인 결과" 절로 적는다.

**Files:**
- Modify: `docs/superpowers/specs/2026-12-19-model-per-task-design.md` (끝에 절 추가)

- [ ] **Step 1: 의존성 설치**

Run: `pnpm install`
Expected: 오류 없이 끝남.

- [ ] **Step 2: Claude 목록 수집이 토큰을 쓰는지 확인**

임시 스크립트(저장소 밖 scratch 폴더)로 SDK `query()`를 스트리밍 입력 모드(아무 메시지도 내보내지 않는 async generator)로 열고 `supportedModels()`를 부른 뒤 닫는다. 받은 목록과, 결과 메시지가 있었다면 그 `usage`를 출력한다.
Expected: 목록이 나오고 메시지 스트림에 `result`가 없거나 사용량이 0.
쓴다면: **멈추고 사용자에게 보고한다.**

- [ ] **Step 3: Codex 목록 수집 확인**

태리의 Codex 홈(`<stateDir>/codex-home`, 없으면 임시 폴더)을 `CODEX_HOME`으로 주고 `codex debug models`를 실행한다.
Expected: `{ models: [{ slug, display_name, description, visibility, ... }] }` 형태의 JSON. API 키만 있을 때와 키가 없을 때의 출력과 종료 코드를 적는다.

- [ ] **Step 4: 없는 모델 이름의 오류 문구 수집**

`claude -p "hi" --model tarry-no-such-model`과 `codex exec -m tarry-no-such-model "hi"`를 돌려 오류 문구를 그대로 적는다.

- [ ] **Step 5: 스펙에 "확인 결과" 절을 쓰고 커밋**

```bash
git add docs/superpowers/specs/2026-12-19-model-per-task-design.md docs/superpowers/plans/2026-12-19-model-per-task.md
git commit -m "docs: model per task spec, plan and probe results"
```

---

### Task 1: 공유 타입과 상황별 모델 결정

**Files:**
- Create: `packages/shared/src/models.ts` (그리고 `packages/shared/src/index.ts`에서 내보내기)
- Modify: `apps/runtime/src/config.ts` (engines 스키마), `apps/runtime/src/engines/manager.ts` (`backgroundModel`), `apps/runtime/src/engines/codex.ts` (`codexArgs`), `apps/runtime/src/engines/types.ts` (`AdapterInput`)
- Test: `apps/runtime/test/config.test.ts`, `apps/runtime/test/codex.test.ts`, `apps/runtime/test/claude.test.ts`, 새 파일 `apps/runtime/test/manager.test.ts`

**Interfaces:**
- Produces (`@tarry/shared`):
  ```ts
  export type ModelSlot = 'chat' | 'wiki' | 'light';
  export interface ModelEntry { id: string; name: string; description?: string; /** Claude: full id an alias resolves to */ resolved?: string }
  export interface EngineModels { fetchedAt: string; models: ModelEntry[] }
  export type ModelCatalogData = Partial<Record<Engine, EngineModels>>;
  export interface ModelUnavailableNotice { engine: Engine; model: string; slot: ModelSlot }
  ```
- Produces (runtime):
  - config `engines`: `claudeWikiModel`, `claudeLightModel`, `codexWikiModel`, `codexLightModel` (모두 `z.string().min(1).optional()`)
  - `export function slotOf(kind: UsageKind): ModelSlot` in `manager.ts` (`chat`→`chat`, `wiki`→`wiki`, 나머지→`light`)
  - `EngineManager.modelFor(engine: Engine, kind: UsageKind): string | undefined` (public; `backgroundModel`을 대체). `chat`이면 `claudeModel`/`codexModel`.
  - `AdapterInput.defaultModel?: boolean` — true면 어댑터가 설정된 모델과 `input.model`을 모두 무시하고 엔진 기본을 쓴다.

- [ ] **Step 1: 실패하는 테스트 작성**

`manager.test.ts`:
```ts
// cfg(engines) builds a RuntimeConfig via parseConfig with the given engines patch
it.each([
  [{}, 'claude-code', 'wiki', 'sonnet'],
  [{}, 'claude-code', 'summary', 'haiku'],
  [{}, 'claude-code', 'title', 'haiku'],
  [{}, 'claude-code', 'chat', undefined],
  [{ claudeModel: 'opus' }, 'claude-code', 'chat', 'opus'],
  [{ claudeBackgroundModel: 'x' }, 'claude-code', 'wiki', 'x'],
  [{ claudeBackgroundModel: 'x', claudeWikiModel: 'w' }, 'claude-code', 'wiki', 'w'],
  [{ claudeLightModel: 'l' }, 'claude-code', 'bookmark', 'l'],
  [{}, 'codex', 'wiki', undefined],
  [{ codexModel: 'c' }, 'codex', 'chat', 'c'],
  [{ codexModel: 'c' }, 'codex', 'wiki', undefined],
  [{ codexWikiModel: 'cw' }, 'codex', 'wiki', 'cw'],
  [{ codexLightModel: 'cl' }, 'codex', 'other', 'cl'],
])('modelFor(%j, %s, %s) = %s', (engines, engine, kind, want) => { expect(manager(engines).modelFor(engine, kind)).toBe(want); });
```
`codex.test.ts`: `codexArgs`가 `input.model: 'm2'`이고 `codexModel: 'm1'`일 때 `-m m2`를 넣는다. `defaultModel: true`면 `-m`이 없다.
`claude.test.ts`: `defaultModel: true`면 `claudeQueryOptions` 결과에 `model`이 없다 (`claudeModel`이 설정돼 있어도).
`config.test.ts`: 새 네 항목이 파싱되고 빈 문자열은 거부된다.

- [ ] **Step 2: 실패 확인**

Run: `pnpm -C apps/runtime exec vitest run test/manager.test.ts test/codex.test.ts test/claude.test.ts test/config.test.ts`
Expected: 새 테스트가 FAIL.

- [ ] **Step 3: 구현**

`oneShot`은 `this.modelFor(engine, kind)`를 쓴다. Codex의 `undefined`는 "대화 모델 그대로"이므로 `codexArgs`의 순서는 `defaultModel` → `input.model` → `e.codexModel`.

- [ ] **Step 4: 통과 확인**

Run: 같은 명령 + `pnpm -C apps/runtime typecheck`
Expected: PASS.

- [ ] **Step 5: 커밋**

```bash
git commit -am "runtime: model per task slot for Claude and Codex"
```

---

### Task 2: 사라진 모델 분류와 대체 실행

**Files:**
- Modify: `apps/runtime/src/engines/types.ts` (`EngineError` 코드, `AdapterResult`), `apps/runtime/src/engines/claude.ts` (`failure`), `apps/runtime/src/engines/codex.ts` (`classify`), `apps/runtime/src/engines/manager.ts` (`run`, `oneShot`), `apps/runtime/src/i18n.ts`, `apps/runtime/src/jobs/processor.ts` (대화 답변 끝 한 줄)
- Test: `apps/runtime/test/manager.test.ts`, `claude.test.ts`, `codex.test.ts`, `processor.test.ts`

**Interfaces:**
- Consumes: Task 1의 `modelFor`, `slotOf`, `AdapterInput.defaultModel`, `ModelUnavailableNotice`.
- Produces:
  - `EngineError` 코드에 `'model_unavailable'` 추가.
  - `export function isModelUnavailable(message: string): boolean` in `types.ts` (두 어댑터가 함께 씀).
  - `AdapterResult.modelFallback?: { model: string; slot: ModelSlot; first: boolean }` — 대체 실행이 일어났을 때만. `first`는 이 (엔진, 모델) 쌍을 이번 런타임에서 처음 알리는 경우 true.
  - `EngineManager.onModelUnavailable: ((n: ModelUnavailableNotice) => void) | null` — 쌍마다 한 번만 불린다.
  - i18n 키 `modelUnavailable` (`{model}`):
    - ko: `모델 \`{model}\`를 더 이상 쓸 수 없어서 기본 모델로 대신 실행했어요. PC 설정 > 엔진에서 모델을 다시 골라주세요.`
    - en: `The model \`{model}\` is no longer available, so the default model ran instead. Pick a model again in Settings > Engine on your PC.`

- [ ] **Step 1: 실패하는 테스트 작성**

`isModelUnavailable` (Task 0에서 모은 실제 문구 두 개를 첫 두 줄에 넣는다):
```ts
it.each([
  ['<Task 0의 Claude 문구>', true],
  ['<Task 0의 Codex 문구>', true],
  ['The model `gpt-x` does not exist or you do not have access to it.', true],
  ['model: claude-old-1 is deprecated', true],
  ['unknown model "foo"', true],
  ['The model is overloaded. Please try again later.', false],
  ['Rate limit reached for model gpt-x', false],
  ['invalid api key', false],
  ['No conversation found with session ID abc', false],
])('%s -> %s', (m, want) => expect(isModelUnavailable(m)).toBe(want));
```
`manager.test.ts` (가짜 어댑터가 호출 입력을 기록):
```ts
it('retries once with the engine default when the chosen model is gone', async () => {
  // engines: { claudeModel: 'gone' }; adapter throws EngineError(..., 'model_unavailable') unless input.defaultModel
  const r = await m.run('claude-code', input, sink);
  expect(calls).toHaveLength(2);
  expect(calls[1].defaultModel).toBe(true);
  expect(calls[1].sessionId).toBe(input.sessionId);          // the session is kept
  expect(r.modelFallback).toEqual({ model: 'gone', slot: 'chat', first: true });
  expect(notices).toEqual([{ engine: 'claude-code', model: 'gone', slot: 'chat' }]);
});
it('notifies once per engine and model', async () => { /* run twice: notices length 1, second r.modelFallback.first === false */ });
it('does not retry when no model was chosen', async () => { /* engines: {}, kind chat: throws model_unavailable, calls length 1 */ });
it('rethrows when the default model fails too', async () => { /* adapter always throws: calls length 2, error code model_unavailable */ });
it('oneShot falls back the same way', async () => { /* kind 'wiki', default sonnet gone: second call has defaultModel true, notice slot 'wiki' */ });
it('runs at most three times with a failed resume and a missing model', async () => { /* first call resume_failed, second model_unavailable, third ok */ });
it('passes an abort through the fallback', async () => { /* second call throws EngineError('aborted','aborted'): rejects with code aborted */ });
```
`processor.test.ts`: 엔진 결과에 `modelFallback: { model: 'gone', slot: 'chat', first: true }`가 있으면 대화 답변 텍스트가 `modelUnavailable` 문구로 끝난다. `first: false`면 붙지 않는다.

- [ ] **Step 2: 실패 확인**

Run: `pnpm -C apps/runtime exec vitest run test/manager.test.ts test/claude.test.ts test/codex.test.ts test/processor.test.ts`
Expected: 새 테스트 FAIL.

- [ ] **Step 3: 구현**

- `failure()`와 `classify()`에서 `resume_failed` 검사 다음, `auth` 검사 앞에 `isModelUnavailable`을 본다.
- 대체 실행 로직은 `manager.ts`의 private 메서드 하나(`withModelFallback(engine, kind, model, exec)`)에 두고 `run`과 `oneShot`이 함께 쓴다. `run`은 `prepare()` 전에 `kind`에 맞는 모델을 `input.model`로 넣는다 (`chat`은 넣지 않는다: 어댑터가 설정값을 쓴다). 알린 쌍은 `Set<string>`(`engine + '\n' + model`)으로 기억한다.
- `processor.ts`: `engines.run` 뒤, `res.modelFallback?.first`면 `a.emitter.appendText('\n\n' + rt(a.lang, 'modelUnavailable', { model }))`.

- [ ] **Step 4: 통과 확인**

Run: 같은 명령 + `pnpm -C apps/runtime typecheck`
Expected: PASS.

- [ ] **Step 5: 커밋**

```bash
git commit -am "runtime: fall back to the default model when the chosen one is gone"
```

---

### Task 3: 모델 목록 모듈

**Files:**
- Create: `apps/runtime/src/engines/modelCatalog.ts`
- Test: `apps/runtime/test/modelCatalog.test.ts`

**Interfaces:**
- Consumes: `ModelEntry`, `EngineModels`, `ModelCatalogData` (`@tarry/shared`).
- Produces:
  ```ts
  export const MODEL_REFRESH_MS = 12 * 60 * 60 * 1000;
  export type ModelFetcher = () => Promise<ModelEntry[]>;
  export class ModelCatalog {
    constructor(o: { file: string; fetchers: Partial<Record<Engine, ModelFetcher>>; isAvailable(e: Engine): boolean; log: Logger; now?: () => number; onChange?: (d: ModelCatalogData) => void });
    /** Read the saved file. A missing or broken file is an empty catalog. */
    load(): Promise<void>;
    /** Fetch engines whose list is older than MODEL_REFRESH_MS (all of them with force). Never throws. */
    refresh(opts?: { force?: boolean }): Promise<ModelCatalogData>;
    get data(): ModelCatalogData;
  }
  export function parseCodexModels(json: unknown): ModelEntry[];
  export function parseClaudeModels(list: unknown): ModelEntry[];
  export function codexModelFetcher(getConfig: () => RuntimeConfig, log: Logger): ModelFetcher;
  export function claudeModelFetcher(getConfig: () => RuntimeConfig): ModelFetcher;
  ```

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
it('parseCodexModels keeps only listed models', () => {
  expect(parseCodexModels({ models: [
    { slug: 'gpt-a', display_name: 'GPT-A', description: 'd', visibility: 'list' },
    { slug: 'gpt-b', display_name: 'GPT-B', visibility: 'hide' },
    { display_name: 'no slug', visibility: 'list' },
  ] })).toEqual([{ id: 'gpt-a', name: 'GPT-A', description: 'd' }]);
  expect(parseCodexModels('nope')).toEqual([]);
});
it('parseClaudeModels maps value, displayName and resolvedModel', () => {
  expect(parseClaudeModels([{ value: 'sonnet', displayName: 'Sonnet', description: 'x', resolvedModel: 'claude-sonnet-5' }, { displayName: 'no value' }]))
    .toEqual([{ id: 'sonnet', name: 'Sonnet', description: 'x', resolved: 'claude-sonnet-5' }]);
});
it('fetches on first refresh, then waits 12 hours', async () => { /* now=t0: fetch called once; now=t0+11h59m: not called; now=t0+12h: called */ });
it('force ignores the 12 hours', async () => {});
it('skips an engine that is not available', async () => {});
it('keeps the old list and fetchedAt when a fetch fails', async () => { /* fetcher rejects: data unchanged, refresh resolves, log.warn called */ });
it('keeps the old list when a fetch returns nothing', async () => {});
it('calls onChange and writes the file only when the models changed', async () => { /* same list again: fetchedAt moves, onChange not called a second time */ });
it('treats a broken file as empty', async () => { /* file content '{oops' : load() resolves, data is {} , next refresh fetches */ });
```
파일은 `fs.mkdtemp`로 만든 임시 폴더를 쓴다.

- [ ] **Step 2: 실패 확인**

Run: `pnpm -C apps/runtime exec vitest run test/modelCatalog.test.ts`
Expected: FAIL (모듈 없음).

- [ ] **Step 3: 구현**

- 같은 목록이 다시 오면 `fetchedAt`만 메모리에서 갱신하고 파일도 쓴다 (다음 시작 때 12시간을 지키기 위해). `onChange`는 모델 배열이 달라졌을 때만.
- `codexModelFetcher`: `runProcess`로 `codex debug models`, 환경은 `CodexAdapter.run`과 같은 `CODEX_HOME`·API 키, 제한 시간 20초. Task 0에서 본 종료 코드가 0이 아니면 reject.
- `claudeModelFetcher`: Task 0에서 확인한 방식 그대로. 끝나면 쿼리를 닫는다. 제한 시간 20초.

- [ ] **Step 4: 통과 확인**

Run: 같은 명령 + `pnpm -C apps/runtime typecheck`
Expected: PASS.

- [ ] **Step 5: 커밋**

```bash
git add apps/runtime/src/engines/modelCatalog.ts apps/runtime/test/modelCatalog.test.ts
git commit -m "runtime: model catalog fetched from the engines, at most every 12 hours"
```

---

### Task 4: 런타임에 연결 (시작, 주기, 상태 줄, 제어 동작)

**Files:**
- Modify: `apps/runtime/src/runtime.ts`, `apps/runtime/src/status.ts`, `apps/runtime/src/http/server.ts` (`ControlCommandSchema`와 62행 주석)
- Test: `apps/runtime/test/http.test.ts`, 런타임 시작을 다루는 기존 테스트 파일 (없으면 `apps/runtime/test/runtimeModels.test.ts`를 만들고 `Runtime` 옵션에 `modelCatalog` 주입점을 둔다)

**Interfaces:**
- Consumes: `ModelCatalog`, `MODEL_REFRESH_MS`, `EngineManager.onModelUnavailable`.
- Produces:
  - `StatusLine`에 `{ type: 'models'; engines: ModelCatalogData }` 추가. `error` 줄에 선택 필드 `engine?: Engine; model?: string; slot?: ModelSlot`.
  - 제어 동작 `models_get` → `{ engines: ModelCatalogData, unavailable: ModelUnavailableNotice[] }`, `models_refresh` → 강제 갱신 뒤 같은 모양.
  - 상태 폴더 파일 이름: `model-catalog.json`.

- [ ] **Step 1: 실패하는 테스트 작성**

- `ControlCommandSchema`가 `{ action: 'models_get' }`, `{ action: 'models_refresh' }`를 받는다.
- 런타임 시작 뒤 `MemoryStatusEmitter.lines`에 `type: 'models'`가 하나 있고, 가짜 fetcher의 목록이 들어 있다.
- `models_refresh` 제어가 fetcher를 다시 부른다 (12시간 안이어도).
- `onModelUnavailable`이 불리면 `{ type: 'error', code: 'model_unavailable', fatal: false, engine, model, slot }` 줄이 나가고, `models_get`의 `unavailable`에 들어 있다.
- `stop()` 뒤에는 주기 타이머가 남지 않는다 (가짜 타이머로 12시간을 넘겨도 fetcher가 불리지 않는다).

- [ ] **Step 2: 실패 확인**

Run: `pnpm -C apps/runtime exec vitest run test/http.test.ts test/runtimeModels.test.ts`
Expected: FAIL.

- [ ] **Step 3: 구현**

- 시작 순서: `engines.detect()` 다음에 `catalog.load()`, 그리고 `void catalog.refresh()` (기다리지 않는다: 시작을 늦추지 않기 위해). `load()` 직후 저장된 목록으로 `models` 줄을 한 번 낸다.
- `setInterval(() => void catalog.refresh(), MODEL_REFRESH_MS)`, `stop()`에서 `clearInterval`.
- `redetect_engines`와 `reload_config` 끝에 `void catalog.refresh()`를 부른다 (키를 새로 넣은 직후 목록이 뜨도록. 12시간 안이면 아무 일도 하지 않고, 목록이 없는 엔진만 가져온다).

- [ ] **Step 4: 통과 확인**

Run: `pnpm -C apps/runtime test && pnpm -C apps/runtime typecheck`
Expected: 전체 PASS.

- [ ] **Step 5: 커밋**

```bash
git commit -am "runtime: publish the model catalog and model notices to the host"
```

---

### Task 5: PC 데이터 계층

**Files:**
- Modify: `apps/pc/src/data/ports.ts`, `apps/pc/src/data/live/runtime.ts` (`engineOptionConfig`, `onStatus`), `apps/pc/src/data/live/localControls.ts` (`createEngineOptionSetter`), `apps/pc/src/data/live/liveClient.ts`, `apps/pc/src/data/mock/client.ts`, `apps/pc/src/data/hooks.ts`
- Create: `apps/pc/src/data/live/models.ts`
- Test: `apps/pc/src/data/live/runtime.test.ts`, 새 파일 `apps/pc/src/data/live/models.test.ts`

**Interfaces:**
- Consumes: 런타임의 `models` 상태 줄, `error`(`model_unavailable`) 줄, `models_get`, `models_refresh`.
- Produces:
  ```ts
  // ports.ts
  export interface EngineOption { model?: string; wikiModel?: string; lightModel?: string; thinking?: string }
  export type EngineOptionPatch = Partial<Record<'model' | 'wikiModel' | 'lightModel' | 'thinking', string | null>>;
  // SettingsPort.setEngineOption(engine: Engine, patch: EngineOptionPatch): Promise<void>
  export interface ModelsState { catalog: ModelCatalogData; unavailable: ModelUnavailableNotice[] }
  export interface ModelsPort extends Store<ModelsState> { refresh(): Promise<void> }
  // hooks.ts
  export function useModels(): ModelsState & { refresh(): Promise<void> }
  // live/models.ts
  export function createModelsStore(runtime: Pick<RuntimeController, 'control'>): ModelsPort & { onStatus(line: Record<string, unknown>): void; pull(): Promise<void> }
  ```
  `RuntimeDeps`에 `onModelStatus?(line: Record<string, unknown>): void`와 `onReady?(): void`를 더한다.

- [ ] **Step 1: 실패하는 테스트 작성**

`runtime.test.ts`:
```ts
it('maps the wiki and light models of both engines', () => {
  expect(engineOptionConfig({ 'claude-code': { wikiModel: 'w', lightModel: ' l ' }, codex: { wikiModel: 'cw' } }, undefined, true)).toMatchObject({
    claudeWikiModel: 'w', claudeLightModel: 'l', codexWikiModel: 'cw', codexLightModel: null, claudeModel: null,
  });
  expect(engineOptionConfig({}, undefined, false)).not.toHaveProperty('claudeWikiModel');
});
```
`models.test.ts`:
- `onStatus({ type: 'models', engines })`가 `catalog`를 바꾼다.
- `onStatus({ type: 'error', code: 'model_unavailable', engine: 'codex', model: 'm', slot: 'wiki' })`가 `unavailable`에 더한다. 같은 알림이 두 번 와도 하나.
- `pull()`이 `models_get` 결과로 둘 다 채운다. 제어가 실패하면 상태를 그대로 두고 던지지 않는다.
- `refresh()`가 `models_refresh`를 보내고 결과로 채운다.
- 모양이 틀린 줄(`engines`가 문자열)은 무시한다.

`createEngineOptionSetter` 기존 테스트에 `wikiModel`, `lightModel` 지우기와 넣기 경우를 더한다.

- [ ] **Step 2: 실패 확인**

Run: `pnpm -C apps/pc exec vitest run src/data/live`
Expected: 새 테스트 FAIL.

- [ ] **Step 3: 구현**

`liveClient.ts`에서 스토어를 만들고 `onModelStatus`에 `store.onStatus`, `onReady`에 `store.pull`을 건다. mock 클라이언트는 Claude 세 개, Codex 두 개의 고정 목록과 빈 `unavailable`을 준다.

- [ ] **Step 4: 통과 확인**

Run: `pnpm -C apps/pc exec vitest run src/data && pnpm -C apps/pc typecheck`
Expected: PASS.

- [ ] **Step 5: 커밋**

```bash
git commit -am "pc: wiki and light model options, model catalog store"
```

---

### Task 6: PC 설정 화면

**Files:**
- Modify: `apps/pc/src/screens/settings/SettingsScreen.tsx` (`EngineOptionRows`), `apps/pc/src/i18n/ko.ts`, `apps/pc/src/i18n/en.ts`
- Create: `apps/pc/src/screens/settings/ModelSelect.tsx`
- Test: `apps/pc/src/screens/settings.test.tsx`

**Interfaces:**
- Consumes: `useSettings().setEngineOption(engine, EngineOptionPatch)`, `useModels()`.
- Produces:
  ```ts
  // ModelSelect.tsx
  export function modelChoices(engine: Engine, catalog: ModelCatalogData): ModelEntry[]   // the engine's list, or the fixed list when it has none
  export function isListed(engine: Engine, model: string, catalog: ModelCatalogData): boolean
  export function ModelSelect(props: { engine: Engine; slot: ModelSlot; value: string | undefined; onChange(v: string | null): void }): JSX.Element
  ```
  고정 목록: Claude `opus`, `sonnet`, `haiku` (이름은 기존 `settings.engine.models.*`), Codex 없음(직접 입력만).

i18n (`settings.engine` 아래, ko / en):
- `slots.chat`: `대화` / `Chat`
- `slots.wiki`: `위키 정리` / `Wiki sorting`
- `slots.light`: `가벼운 작업` / `Light tasks`
- `slotHint.chat`: `대화에 쓰는 모델이에요.` / `The model for chat.`
- `slotHint.wiki`: `대화 내용을 위키로 정리할 때 쓰는 모델이에요.` / `The model that sorts conversations into the wiki.`
- `slotHint.light`: `요약, 제목 짓기, 북마크 분류에 쓰는 모델이에요.` / `The model for summaries, titles and bookmark sorting.`
- `notListed`: `목록에 없는 모델이에요.` / `This model is not in the list.`
- `unavailable`: `모델 {{model}}를 더 이상 쓸 수 없어서 기본 모델로 대신 실행했어요. 모델을 다시 골라주세요.` / `The model {{model}} is no longer available, so the default model ran instead. Pick a model again.`
- `refreshModels`: `목록 새로 고침` / `Refresh list`
- `modelsUpdated`: `{{when}}에 확인했어요` / `Checked {{when}}`
- 기존 `modelHint`는 지운다.

- [ ] **Step 1: 실패하는 테스트 작성**

```ts
it('isListed accepts ids, resolved ids and the fixed Claude aliases', () => {
  const cat = { 'claude-code': { fetchedAt: 't', models: [{ id: 'claude-sonnet-5', name: 'Sonnet 5' }, { id: 'opus', name: 'Opus', resolved: 'claude-opus-5-5' }] } };
  expect(isListed('claude-code', 'claude-sonnet-5', cat)).toBe(true);
  expect(isListed('claude-code', 'claude-opus-5-5', cat)).toBe(true);
  expect(isListed('claude-code', 'sonnet', cat)).toBe(true);   // an alias the list does not carry
  expect(isListed('claude-code', 'claude-old-1', cat)).toBe(false);
  expect(isListed('codex', 'anything', {})).toBe(true);         // no list yet: nothing to warn about
});
it('modelChoices falls back to the fixed list', () => {
  expect(modelChoices('claude-code', {}).map((m) => m.id)).toEqual(['opus', 'sonnet', 'haiku']);
  expect(modelChoices('codex', {})).toEqual([]);
});
```
화면 테스트 (mock 클라이언트):
- 엔진 섹션에 "대화", "위키 정리", "가벼운 작업" 세 줄이 있다.
- 위키 정리 칸에서 목록의 모델을 고르면 `setEngineOption('claude-code', { wikiModel: '<id>' })`가 불린다. "기본값"을 고르면 `{ wikiModel: null }`.
- 저장값이 목록에 없으면 칸이 "직접 입력" 상태로 그 값을 보이고 `목록에 없는 모델이에요.`가 보인다.
- `unavailable`에 `{ engine, model: 'gone', slot: 'light' }`가 있고 저장된 `lightModel`이 `gone`이면 경고 문구가 보인다. 저장값이 다른 모델이면 보이지 않는다.
- 목록이 비어 있는 Codex는 입력 칸만 보이고 경고도 오류 토스트도 없다.
- "목록 새로 고침"을 누르면 `refresh`가 불린다.

- [ ] **Step 2: 실패 확인**

Run: `pnpm -C apps/pc exec vitest run src/screens/settings.test.tsx`
Expected: 새 테스트 FAIL.

- [ ] **Step 3: 구현**

- `EngineOptionRows`의 모델 줄을 `ModelSelect` 세 개로 바꾼다. 기존 선택 + 입력 칸의 동작(blur와 Enter로 저장, 실패 시 토스트)을 `ModelSelect` 안으로 옮긴다.
- 경고는 저장값과 알림의 모델이 같을 때만 그리므로 따로 지우는 코드는 없다.
- 새로 고침 버튼은 세 줄 아래에 한 번만 두고, 옆에 그 엔진의 `fetchedAt`을 `modelsUpdated`로 보인다 (목록이 없으면 숨김).
- 스타일은 기존 `setting-row`, `select-w`, `muted small`을 쓴다. 경고 문구 색은 기존 danger 텍스트 클래스를 찾아 쓴다.

- [ ] **Step 4: 통과 확인**

Run: `pnpm -C apps/pc test && pnpm typecheck`
Expected: 전체 PASS.

- [ ] **Step 5: 커밋**

```bash
git commit -am "pc: pick a model for chat, wiki sorting and light tasks"
```

---

### Task 7: 실제 앱에서 확인하고 문서에 남기기

**Files:**
- Modify: `docs/HANDOVER.md` (이번 작업 항목 추가)

- [ ] **Step 1: 전체 검사**

Run: `pnpm typecheck && pnpm -C apps/runtime test && pnpm -C apps/pc test`
Expected: 전체 PASS.

- [ ] **Step 2: PC 앱을 띄워 확인 (dev 빌드)**

- 설정 > 엔진에 세 칸이 보이고, Claude와 Codex 각각 실제 목록이 뜬다.
- 상태 폴더에 `model-catalog.json`이 생기고, 앱을 다시 띄워도 12시간 안에는 다시 가져오지 않는다 (런타임 로그로 확인).
- 가벼운 작업 칸에 `tarry-no-such-model`을 직접 입력하고 대화를 하나 한다: 제목이 지어지고, 토스트와 그 칸의 경고가 뜬다.
- 대화 칸에 `tarry-no-such-model`을 넣고 메시지를 보낸다: 답이 오고 끝에 안내 한 줄이 붙는다. 두 번째 메시지에는 붙지 않는다.
- 모델을 다시 고르면 경고가 사라진다.
- 화면은 스크린샷으로 본다.

- [ ] **Step 3: HANDOVER에 기록하고 커밋**

무엇을 바꿨는지, 무엇을 실제로 봤고 무엇을 보지 않았는지 (예: Windows, API 키 없는 Codex) 적는다.

```bash
git commit -am "docs: handover note for model per task"
```
