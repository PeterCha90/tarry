# 상황별 모델 선택, 모델 목록 자동 갱신, 사라진 모델 알림

날짜: 2026-12-19
대상: `apps/runtime`, `apps/pc` (Claude Code와 Codex. Ollama는 지금처럼 모델 하나)

## 목표

1. Claude Code와 Codex 모두, 상황마다 어떤 모델을 쓸지 사용자가 설정에서 고른다.
2. 고를 수 있는 모델 목록은 태리가 스스로 최신으로 유지한다. 확인은 하루 최대 두 번.
3. 저장해 둔 모델이 더 이상 제공되지 않아 실행이 실패하면, 서비스는 계속 돌게 하고 사용자에게 모델을 다시 고르라고 알린다.

## 지금 상태

- 대화 모델만 설정에서 고른다 (`claudeModel`, `codexModel`).
- Claude의 백그라운드 작업은 코드에 박혀 있다: 위키 정리는 `sonnet`, 나머지는 `haiku` (`engines/manager.ts`의 `backgroundModel`).
- Codex의 백그라운드 작업은 대화 모델을 그대로 쓴다.
- 설정 화면의 Claude 모델 목록은 `opus`, `sonnet`, `haiku` 세 개로 고정이고, Codex는 직접 입력뿐이다.
- 모델을 못 찾는 오류는 일반 실패(`failed`)로 뭉뚱그려진다.

## 1. 상황 세 가지

`UsageKind`를 사용자에게 보이는 세 칸으로 묶는다.

| 칸 | 포함하는 작업 (`UsageKind`) | Claude 기본값 | Codex 기본값 |
| --- | --- | --- | --- |
| 대화 | `chat` | 엔진 기본 | 엔진 기본 |
| 위키 정리 | `wiki` | `sonnet` | 대화 모델 |
| 가벼운 작업 | `summary`, `title`, `bookmark`, `other` | `haiku` | 대화 모델 |

기본값은 지금 동작과 같다. 아무것도 고르지 않은 사용자는 달라지는 것이 없다.

### 런타임 설정 (`config.ts`의 `engines`)

새 선택 항목 네 개: `claudeWikiModel`, `claudeLightModel`, `codexWikiModel`, `codexLightModel`.
`claudeBackgroundModel`은 계속 읽되, 새 항목이 없을 때만 쓴다 (기존 설정 파일 호환).

`EngineManager.backgroundModel(engine, kind)`이 두 엔진 모두에 대해 값을 돌려준다.

- Claude: `claudeWikiModel` / `claudeLightModel` → `claudeBackgroundModel` → `sonnet` / `haiku`
- Codex: `codexWikiModel` / `codexLightModel` → 없으면 `undefined` (대화 모델 그대로)

Codex 어댑터는 `input.model`이 있으면 `-m`에 그것을 쓰고, 없으면 `codexModel`을 쓴다 (Claude 어댑터와 같은 규칙).

### PC 설정

`EngineOption`에 `wikiModel`, `lightModel`을 더한다. `engineOptionConfig`가 위 네 항목으로 옮긴다. 지우면 reload 때 `null`을 보내 기본값으로 돌아간다 (기존 `model`과 같은 방식).

설정 > 엔진에 "모델" 한 줄 대신 세 줄(대화, 위키 정리, 가벼운 작업)을 둔다. 각 줄은 같은 선택 컴포넌트를 쓴다: `기본값` + 목록의 모델들 + `직접 입력`. 생각 깊이(Thinking)는 지금처럼 대화에만 적용한다.

## 2. 모델 목록

### 어디서 가져오나

태리가 따로 목록 서버를 두지 않는다. 각 엔진이 자기 계정으로 쓸 수 있는 모델을 직접 알려준다.

- **Claude**: Agent SDK의 `Query.supportedModels()` (`value`, `displayName`, `description`, `resolvedModel`).
- **Codex**: `codex debug models` (태리의 `CODEX_HOME`과 API 키 환경으로 실행). `visibility`가 `list`인 것만 쓴다 (`slug`, `display_name`, `description`).

두 방법 모두 메시지를 보내지 않으므로 토큰을 쓰지 않아야 한다. 구현 첫 단계에서 실제로 사용량 0인지 확인하고, Claude 쪽이 토큰을 쓴다면 이 설계를 멈추고 다시 정한다.

### 언제 갱신하나

새 모듈 `apps/runtime/src/engines/modelCatalog.ts`.

- 상태 폴더에 `model-catalog.json`으로 저장한다: 엔진별 `{ fetchedAt, models: [{ id, name, description? }] }`.
- 런타임이 뜰 때, 그 엔진의 `fetchedAt`이 12시간보다 오래됐으면 갱신한다. 실행 중에는 12시간마다 한 번 더 본다. 그래서 하루 최대 두 번이다.
- 쓸 수 없는 엔진(`available: false`)은 건너뛴다.
- 갱신에 실패하면 저장된 목록을 그대로 두고 로그만 남긴다. 다음 주기에 다시 시도한다.
- 목록이 바뀌었을 때만 파일을 쓰고 PC에 알린다.

### PC로 전달

- 상태 줄 `{ type: 'models', engines: { 'claude-code': {...}, codex: {...} } }`을 런타임 시작 때와 목록이 바뀔 때 내보낸다.
- 제어 동작 `refresh_models`를 더한다. 설정 화면의 "목록 새로 고침" 버튼이 쓴다 (12시간 제한을 무시하고 한 번 갱신).
- PC는 받은 목록을 스토어에 두고 선택 컴포넌트에 넣는다. 목록이 아직 없으면 지금의 고정 목록(Claude `opus`/`sonnet`/`haiku`, Codex 직접 입력)으로 보여준다.
- 저장된 모델이 목록에 없으면 선택 칸은 `직접 입력` 상태로 그 값을 보여준다.

## 3. 사라진 모델

### 실패를 알아보기

`EngineError`에 코드 `model_unavailable`을 더한다. Claude의 `failure()`와 Codex의 `classify()`에서, 오류 문구가 모델을 찾지 못했거나 지원이 끝났다는 뜻이면 이 코드로 분류한다 (예: `model ... not found`, `does not exist`, `not supported`, `deprecated`, `unknown model`, `invalid model`). 실제 문구는 구현 때 존재하지 않는 모델 이름으로 두 엔진을 돌려 확인하고 테스트에 고정한다.

### 서비스는 계속 돌게

`EngineManager.run`과 `oneShot`에서 `model_unavailable`이 나고, 그 실행이 사용자가 고른 모델(엔진 기본이 아닌 값)을 쓰고 있었다면, 모델 지정을 빼고 엔진 기본 모델로 한 번 다시 실행한다. 기본 모델로도 실패하면 그 오류를 그대로 올린다.

Claude의 위키/가벼운 작업 칸은 기본 제공 모델(Sonnet/Haiku)로 먼저 넘어가고, 그것도 없으면 엔진 기본 모델로 한 번 더 실행한다. 대화 칸과 Codex는 바로 엔진 기본 모델로 간다. 이미 도구를 실행한 턴은 부작용이 있어서 다시 실행하지 않고 오류를 그대로 올린다.

### 사용자에게 알리기

다시 실행이 일어나면 런타임이 알림을 낸다. 같은 (엔진, 모델) 쌍은 런타임이 켜져 있는 동안 한 번만 알린다.

- 상태 줄 `{ type: 'error', code: 'model_unavailable', message, fatal: false, engine, model, slot }`.
- PC: 토스트를 띄우고, 설정 > 엔진의 해당 칸 위에 경고 문구를 고정한다: "모델 `X`를 더 이상 쓸 수 없어서 기본 모델로 대신 실행했어요. 모델을 다시 골라주세요." 사용자가 그 칸의 모델을 바꾸면 사라진다.
- 대화에서 일어났다면 그 답변 끝에 같은 뜻의 한 줄을 붙인다. 폰에서만 쓰는 사용자도 알 수 있게 하기 위해서다.

### 미리 알리기 (가벼운 경고)

목록을 갱신한 뒤, 저장된 모델이 목록에 없으면 설정 칸 아래에 "목록에 없는 모델이에요"라고만 표시한다. 직접 입력한 모델은 목록에 없어도 동작할 수 있으므로 토스트나 대체 실행은 하지 않는다. Claude는 `value`와 `resolvedModel` 둘 다와 비교한다.

## 하지 않는 것

- Ollama의 상황별 모델.
- 모바일 앱의 설정 화면 (모델 설정은 PC에만 있다).
- 상황별 Thinking 수준.
- 사라진 모델을 다른 모델로 자동 교체해 저장하는 것. 저장값은 사용자가 바꿀 때까지 그대로 둔다.

## 테스트

- `manager`: 엔진과 `UsageKind`별 모델 결정 (새 항목, `claudeBackgroundModel` 호환, 기본값), `model_unavailable` 때 기본 모델로 한 번 재실행, 기본 모델 실행은 재실행하지 않음.
- `codex`, `claude`: `input.model` 우선, 오류 문구 분류.
- `modelCatalog`: 12시간 판단, 실패 시 기존 목록 유지, 바뀔 때만 알림, Codex `visibility` 걸러내기.
- `config`: 새 항목 파싱.
- PC: `engineOptionConfig` 매핑, 설정 화면 세 칸, 목록 없을 때 고정 목록, 경고 표시와 해제.
- 실제 확인: 설치한 PC 앱에서 두 엔진의 목록이 뜨는지, 존재하지 않는 모델 이름을 넣고 대화와 위키 정리가 기본 모델로 이어지며 알림이 뜨는지.

## 확인 결과 (2026-12-19)

환경: Agent SDK 0.3.337, claude 2.1.349, codex-cli 0.167.0. Claude는 로그인된 상태, Codex는 "Logged in using ChatGPT" 상태로 확인했어요. `OPENAI_API_KEY`는 환경에 없어서 API 키로 돌리는 확인은 건너뛰었어요.

### 토큰 사용

- **Claude 목록**: 토큰을 쓰지 않아요. 사용자 메시지를 한 번도 보내지 않았고, 메시지 스트림에는 `result`를 포함해 아무 메시지도 오지 않았어요. 멈출 이유 없음.
- **Codex 목록**: `codex debug models`는 모델 호출 없이 목록만 출력해요. 토큰을 쓰지 않아요.

### Claude: 동작한 호출 모양

입력으로 아무것도 내보내지 않는 async generator를 주고 `supportedModels()`만 부른 뒤 `close()`해요. 목록이 오기까지 약 4.4초, 닫기까지 합쳐 약 5초가 걸렸어요 (프로세스 시작 포함).

```ts
let release!: () => void;
const gate = new Promise<void>((r) => (release = r));
async function* input() { await gate; } // 메시지를 내보내지 않음
const q = query({ prompt: input(), options: { abortController, cwd, settingSources: [] } });
const drain = (async () => { for await (const _ of q) { /* 아무 메시지도 안 옴 */ } })();
const models = await q.supportedModels(); // ModelInfo[]
release(); q.close();
```

`ModelInfo`: `value`, `resolvedModel`, `displayName`, `description`, `supportsEffort`, `supportedEffortLevels`, `supportsAdaptiveThinking` 등. 13개가 왔고 `default`, `opus`, `sonnet`, `haiku` 같은 별칭 행과 `claude-fable-5-2`, `claude-opus-4-6` 같은 전체 이름 행이 섞여 있어요.

### Codex: `codex debug models` 세 가지 실행

| 실행 | 종료 코드 | stdout / stderr | 시간 | 모델 수 |
| --- | --- | --- | --- | --- |
| (a) 기본 홈 (`CODEX_HOME`은 Orca 계정 홈, `~/.codex`로 줘도 동일) | 0 | stdout에 `{"models":[...]}` 263KB, stderr 비어 있음 | 0.15초 (다른 실행은 1.5초) | 5개 (`list` 2, `hide` 3) |
| (b) 비어 있는 새 `CODEX_HOME`, 키 없음 | 0 | stdout에 `{"models":[...]}` 745KB, stderr 비어 있음 (홈에 `tmp` 폴더만 생김) | 0.02초 | 12개 (`list` 9, `hide` 3) |
| (c) 빈 홈 + `OPENAI_API_KEY` | 건너뜀 | 환경에 키가 없어서 실행하지 않았어요 | - | - |

- (b)는 0.02초라 네트워크 요청 없이 codex 바이너리에 들어 있는 목록을 돌려주는 것으로 보여요. 계정 로그인이 없어도 오류 없이 목록이 나와요.
- 항목 필드: `slug`, `display_name`, `description`, `visibility`, `default_reasoning_level`, `supported_reasoning_levels` (`[{effort, description}]`) 등. 한 항목이 크므로 파싱은 필요한 필드만 읽어야 해요.

### 없는 모델 이름의 오류 문구 (`tarry-no-such-model`)

**Claude** `claude -p "hi" --model tarry-no-such-model`: 종료 코드 1, stdout에 아래 문장, stderr에는 안내 줄 두 개.

```
There's an issue with the selected model (tarry-no-such-model). It may not exist or you may not have access to it.
```

`--output-format stream-json --verbose`에서는 `type: "result"`, `subtype: "success"`, `is_error: true`, `api_error_status: 404`이고 `result` 값이 위 문장이에요. `usage`는 전부 0, `total_cost_usd`는 0이에요. 그 앞의 `assistant` 메시지는 `model: "<synthetic>"`이에요. stderr 보조 줄:

```
Claude Code doesn't recognize the model "tarry-no-such-model", so it assumes a context window of 1m tokens. Update Claude Code, or see https://code.claude.com/docs/en/model-config#correct-the-window-for-a-gateway-or-custom-model-id to set the window.
[claude-code:unrecognized_model] {"model":"tarry-no-such-model","query_source":"sdk"}
```

**Codex** `codex exec --json -m tarry-no-such-model "hi"`: 종료 코드 1. 이벤트 순서는 `thread.started`, 설정 경고 `item.completed`(type `error`), `Model metadata for ... not found` 경고, `turn.started`, `error`, `turn.failed`예요. 오류 이벤트 문구:

```
{"type":"error","message":"The 'tarry-no-such-model' model is not supported when using Codex with a ChatGPT account."}
{"type":"turn.failed","error":{"message":"The 'tarry-no-such-model' model is not supported when using Codex with a ChatGPT account."}}
```

경고 이벤트 (오류가 아니라 `item.completed` 안의 `error` 항목):

```
Model metadata for `tarry-no-such-model` not found. Defaulting to fallback metadata; this can degrade performance and cause issues.
```

텍스트 모드에서는 stderr에 `ERROR: The 'tarry-no-such-model' model is not supported when using Codex with a ChatGPT account.`가 두 번 찍혀요. 위 문구는 ChatGPT 계정 로그인일 때의 것이고, API 키로 쓸 때 문구는 확인하지 못했어요.

### 스펙과 다른 점, 주의할 점

- Claude 오류는 비정상 종료나 예외가 아니에요. `result` 메시지가 `subtype: "success"`로 오고 `is_error: true`와 `api_error_status: 404`로만 구분돼요. 분류기는 `subtype`이 아니라 `is_error`와 `api_error_status`(또는 문구)를 봐야 해요.
- 스펙 예시 정규식(`model ... not found`, `does not exist`, `unknown model`)은 두 엔진의 실제 문구와 맞지 않아요. Claude는 `issue with the selected model ... may not exist`, Codex는 `model is not supported when using Codex`예요. 실제 문구에 맞춰 써야 해요.
- Codex는 `Model metadata for ... not found` 경고가 먼저 오는데, 이것만으로는 실패가 아니에요. 오류로 분류하면 안 돼요.
- Codex 목록은 로그인한 홈(5개)과 빈 홈(12개)이 달라요. 빈 홈의 번들 목록은 계정이 쓸 수 없는 모델을 포함할 수 있어요. 태리 전용 홈에 로그인 정보가 없다면 이 번들 목록이 나온다는 점을 설계에서 고려해야 해요.
- `codex exec`는 git 저장소가 아닌 폴더에서 `--skip-git-repo-check` 없이는 모델 오류까지 가지 못하고 `Not inside a trusted directory`로 끝나요.
