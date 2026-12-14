# Core PC 브라우저로 공공기관 서류 떼기 (설계)

작성일: 2026-12-14. 브랜치: `feat/gov-docs`.

## 사용자 요청

사용자가 태리에게 공공기관 서류(주민등록등본 등)를 떼 달라고 하면, 태리는:

1. Core PC에 조작할 수 있는 브라우저가 있는지 확인한다 (ego lite 우선, 없으면 Aside).
2. 사이트가 요구하는 신원 정보를 사용자에게 묻는다. 인증 방법은 선택지로 제안한다.
3. 그 정보를 사이트에 직접 입력하고 인증 요청을 보낸다.
4. 사용자가 폰에서 승인하면 서류를 발급해서 넘겨준다.

## 결정 사항 (채팅에서 합의)

| 항목 | 결정 |
| --- | --- |
| 브라우저를 누가 움직이나 | 엔진(Claude / Codex)이 ego lite나 Aside로 이동한다. 지금 ego lite를 쓰는 방식과 같다. |
| 신원 정보 | 모델은 값을 절대 보지 못한다. 사용자 기기에서 암호화되어 런타임으로 가고, 런타임이 페이지에 직접 입력한다. |
| 인증 방법 | 실행 시점에 사이트가 보여 주는 간편인증 목록을 읽어서 선택지로 제안한다. 지난번에 쓴 방법을 맨 앞에 둔다. |
| 절대 묻지 않는 것 | 주민등록번호 뒷자리, 공동인증서·금융인증서 비밀번호, 카드·계좌 정보. |
| 보안문자(CAPTCHA) | 그림을 사용자에게 보여 주고 사용자가 직접 입력한다. 자동으로 풀지 않는다. |
| 수수료 | 결제 화면이 나오면 멈추고 브라우저를 사용자에게 넘긴다. |
| 첫 대상 사이트 | 정부24만 (등본, 초본 등 무료 서류). 홈택스, 대법원 전자가족관계등록은 같은 구조로 나중에. |
| 결과 | 사이트가 허용하면 PDF로 저장해서 `save_to_storage`로 저장소 "서류" 폴더(영어 "Documents")에 넣고 채팅으로 알린다. 파일 저장이 안 되면 발급된 화면을 PC에 열어 둔 채 사용자에게 넘긴다. |

## 흐름

```
사용자: "주민등록등본 떼줘"
  └─ 엔진: gov_doc_guide({ site: 'gov24' })            → 진행 안내문 + 쓸 수 있는 브라우저
  └─ 엔진: 브라우저(ego lite / Aside): 정부24 → 등본 신청 → 로그인 → 간편인증
  └─ 엔진: 스냅샷에서 간편인증 목록과 입력 칸 위치(selector)를 읽는다
  └─ 엔진: request_identity({ site, document, methods, fields })
        └─ 폰과 PC 채팅에 IdentityRequest 카드
        └─ 사용자가 인증 방법을 고르고 이름 / 생년월일 / 휴대폰 / 통신사를 입력, 보내기
        └─ 계정 파일 키로 봉인 → agent_jobs 액션 → 런타임이 열어서 보관함(메모리, 10분)에 둔다
        └─ 엔진은 { secret_ref, method, fields }만 받는다
  └─ 엔진: 고른 간편인증 제공자를 클릭
  └─ 엔진: 칸마다 browser_fill_secret({ secret_ref, field, target, selector })   (런타임이 값을 입력)
  └─ 엔진: 인증 요청 클릭
  └─ 엔진: confirm_action("카카오톡에서 인증을 승인한 뒤 '승인했어요'를 눌러 주세요")
  └─ 엔진: 인증 완료 클릭, 로그인됐는지 확인
  └─ 엔진: 사이트가 발급 옵션(과거 주소 포함 등)을 물으면 선택지로 묻는다
  └─ 엔진: 발급, PDF를 작업 폴더에 내려받는다
  └─ 엔진: save_to_storage({ path, folder: '서류' }); 사용자에게 알리고 브라우저 작업 공간을 닫는다
  └─ 런타임: 실행이 끝나면 보관함 항목을 지운다
```

중간에 보안문자가 나오면 `request_captcha`가 그 부분의 스크린샷을 사용자에게 보여 주고, 사용자가 입력한 글자는
같은 봉인 경로로 돌아와 `browser_fill_secret`으로 채워진다.

## 구성 요소

### 런타임 (`apps/runtime`)

**`src/browser/detect.ts`**: 이번 실행에서 쓸 브라우저.
- ego lite: 기존 감지(`capabilities.egoInstalled`)와, PATH 또는 `~/.local/bin`에 있는 `ego-browser`.
- Aside: PATH 또는 `~/.local/bin`에 있는 `aside`.
- `'ego' | 'aside' | null`을 돌려준다. ego가 우선. 실행마다 한 번 확인해서 기억한다.

**`src/browser/driver.ts`**: 모델을 거치면 안 되는 일에만 쓰는, 런타임 자신의 최소한의 브라우저 조작.

```ts
type BrowserTarget =
  | { browser: 'ego'; spaceId: number; page: string }      // 예: { spaceId: 7, page: 'p1' }
  | { browser: 'aside'; targetId: string };

interface BrowserDriver {
  fill(target: BrowserTarget, selector: string, value: string): Promise<void>;
  screenshotElement(target: BrowserTarget, selector: string): Promise<Uint8Array>; // PNG, 보안문자용
}
```

- ego: `ego-browser nodejs`를 실행하고 스크립트를 **표준입력(stdin)**으로 넘긴다. 명령줄 인자에는 넣지 않으므로
  `ps`에 값이 보이지 않는다. 스크립트는 `await taskSpace(spaceId)` 뒤 `task.page(label).fill(selector, value)`.
  값은 `JSON.stringify(value)`로 스크립트에 들어간다. 출력은 성공 여부만 확인하고, 값이 섞일 수 있는 출력은
  로그에 남기지 않는다.
- Aside: `aside repl`에 스크립트를 stdin으로 넘기고 `attachBrowserTab(targetId)` 뒤 `page.fill`. REPL이 터미널
  없이 stdin을 받을 때만 가능하다. 0단계 점검에서 확인한다. 안 되면 Aside는 이동에만 쓰고, 신원 입력에는
  ego lite가 필요하다고 안내한다.
- 호출당 30초 제한. 실패하면 어느 단계에서 실패했는지만 말하고 값은 말하지 않는다.

**`src/secrets/vault.ts`**: `SecretVault` (보관함).
- `request(surfaceId)`: 대기 항목. 봉인된 액션이 오면 풀리고, 취소되면 끝난다.
- 풀리면 `{ ref, method, values: Map<field, string> }`를 무작위 `secret_ref` 이름으로 메모리에만 둔다.
- 보낸 뒤 10분, 또는 실행이 끝날 때 중 먼저 오는 때에 사라진다. 만료, 취소, 같은 실행의 새 요청 때 `wipe(ref)`.
- 솔직한 한계: JS 문자열은 메모리에서 0으로 덮어쓸 수 없다. 대신 보관함은 모든 참조를 끊고, 값을 로그, 결과,
  화면 기록, DB, 기억 어디에도 복사하지 않는다.

**도구 (`src/tools/gov.ts`)**

| 도구 | 입력 | 모델이 받는 것 |
| --- | --- | --- |
| `gov_doc_guide` | `{ site: 'gov24' }` | 그 사이트의 진행 안내문과 `{ browser: 'ego' \| 'aside' \| null }`. `null`이면 ego lite 설치를 권하고 멈추라고 안내한다. |
| `request_identity` | `{ site, document, methods: [{ id, label }], fields: ('name' \| 'birthdate' \| 'phone' \| 'carrier')[] }` | 보낸 뒤 `{ secret_ref, method, fields }`, 아니면 `{ decision: 'cancelled' \| 'timeout' }`. `confirm_action`처럼 최대 10분 기다린다. |
| `request_captcha` | `{ target, image_selector }` | `{ secret_ref, fields: ['captcha'] }` |
| `browser_fill_secret` | `{ secret_ref, field, target, selector }` | `{ filled: true }` 또는 오류. 값은 절대 돌려주지 않는다. |

`methods`는 페이지가 보여 주는 목록이다. 런타임은 지난번에 쓴 방법을 맨 앞에 둔다(`<stateDir>/gov.json`에 방법
이름만 저장). `carrier`는 고정 목록이다(SKT, KT, LG U+, 알뜰폰 SKT/KT/LG U+).

**진행 안내문 (`src/gov/playbook.ts`)**: `gov_doc_guide`가 돌려주는 글. 기본 프롬프트에는 넣지 않는다. 내용:
- 정부24 진행 순서.
- "신원 정보는 직접 입력하지 말고 `browser_fill_secret`을 쓴다."
- "공동인증서·금융인증서는 사용자에게 넘긴다", "결제는 넘긴다", "보안문자는 `request_captcha`."
- "작업 폴더에 내려받은 뒤 `save_to_storage`로 서류 폴더에 넣는다."
- "작업 공간은 닫는다. 파일 저장이 안 될 때만 결과 화면을 남긴다."

**프롬프트**: 언어별로 한 줄. 공공기관 서류 요청은 `gov_doc_guide`로 시작한다.

**엔진 권한**: Aside가 브라우저일 때, `EGO_BASH_RULE`이 `ego-browser`를 허용하듯 `aside` 명령을 허용한다
(`src/engines/claude.ts`, `codex.ts`).

**작업(jobs)**: 채팅 액션 `secure.submit`(`{ surfaceId, sealed }`)과 `secure.cancel`(`{ surfaceId }`)을 새로 두고,
`jobs/processor.ts`에서 `confirm.approve` 옆에서 처리한다. `sealed`는 계정 파일 키로 연다
(`storage/relay.ts`의 `fileKey` 도우미를 공용으로 꺼내 쓴다).

### 공용 (`packages/a2ui`, `packages/shared`)

- 컴포넌트 둘: `IdentityRequest { title, site, document, methods, recommended?, fields }`,
  `CaptchaRequest { title, image }` (image: data URL, 200KB 이하 PNG).
- 액션 `secure.submit`, `secure.cancel`을 `ACTION_NAMES`에 추가하고 `agent` / `chat`으로 분류한다.
- 화면 데이터 모델에는 값을 절대 담지 않는다. 이 컴포넌트들은 입력을 자기 상태에만 두므로 `persistSurface`와
  대화 기록에 값이 남지 않는다.

### PC와 폰 (`packages/a2ui-react`, `packages/a2ui-native`, 두 앱)

- 두 컴포넌트의 렌더러. 인증 방법은 라디오 목록이고 추천 방법이 맨 앞에 표시된다. 칸마다 맞는 키보드(숫자,
  날짜)와 이름·전화번호 자동완성 힌트를 쓴다.
- 보내기: `encryptBytes(fileKey, JSON)` → base64url → `secure.submit`. 보낸 뒤 카드는 "보냈어요"로 바뀌고 입력
  상태를 비운다. 취소 → `secure.cancel`.
- 카드에 왜 이 정보가 필요한지, 태리가 보관하지 않는다는 점을 한 줄로 적는다.
- 승인이 폰에서 일어나므로 두 컴포넌트 모두 폰에서 그려져야 한다. `MOBILE_UNSUPPORTED`는 그대로 둔다.

## 오류 처리

| 상황 | 동작 |
| --- | --- |
| Core PC에 브라우저가 없음 | 그렇다고 말하고 ego lite를 권한다(기존 안내). 그 외에는 아무것도 하지 않는다. |
| Core PC가 꺼져 있음 | 평소의 오프라인 답. 카드는 뜨지 않는다. |
| 입력 카드에 10분 동안 답이 없음 | 도구가 `timeout`을 돌려주고, 모델이 알린 뒤 작업 공간을 닫는다. |
| 5분 안에 승인이 안 됨 | `confirm_action`이 시간 초과. 모델이 브라우저를 사용자에게 넘긴다. |
| 사이트가 정보를 거절함 | 입력한 뒤에는 간편인증 창을 읽지 않는다(값이 그 안에 있다). 알림이 오지 않았다는 답이나 창이 그대로인 것으로 거절을 알고, 닫기 버튼으로 창을 닫은 뒤 새 `request_identity`로 다시 묻는다(이전 ref는 지운다). 최대 2번, 그다음 넘긴다. |
| 사이트 화면이 바뀌어 칸을 못 찾음 | `browser_fill_secret`이 실패 단계를 알려 준다. 새 스냅샷으로 한 번 다시 시도하고, 안 되면 넘긴다. |
| 사용자가 브라우저를 직접 조작함 | 멈춘다(ego lite 규칙). 어디서 멈췄는지 알린다. |
| 결제, 공동인증서, 모르는 보안 프로그램 | 한 줄 설명과 함께 사용자에게 넘긴다. |
| 저장소 저장 실패 | PDF는 작업 폴더에 남고, 답에 그 경로를 적는다. |

## 개인정보와 법적 사항

- 신원 정보는 `agent_jobs.payload`의 암호문으로만 서버를 지난다(저장소 파일과 같은 계정 파일 키 E2E 방식).
  어디에도 평문으로 저장되지 않고, AI 회사로 보내지지 않는다.
- 발급된 PDF에는 개인정보가 들어 있다. 저장소(E2E)와 사용자 PC의 작업 폴더에만 있다.
- 출시 전에 개인정보처리방침에 이 처리에 관한 짧은 항목을 추가한다(배포는 사용자 승인 후).
- 공개 출시 전에 정부24 약관의 자동화 접속 조항을 확인한다. 지금은 사용자 본인이 본인 PC에서 쓰는 용도다.

## 테스트

- **런타임 단위 테스트**:
  - 보관함 만료, 실행 종료와 취소 때 지우기.
  - `request_identity` / `browser_fill_secret` 결과에 입력값이 절대 없음(결과 텍스트로 확인).
  - 봉인된 액션이 계정 키로 열리고, 다른 키는 거부됨.
  - ego 드라이버가 값을 명령줄 인자가 아니라 stdin으로 넘기고, 따옴표와 줄바꿈을 이스케이프함.
  - 감지 순서.
  - `browser: null`일 때의 안내문.
- **a2ui 단위 테스트**: 스키마, 액션 분류, 컴포넌트가 데이터 모델에 값을 담지 않음.
- **렌더러 테스트(PC, 폰)**: 추천 방법이 맨 앞인 선택지, 보내기가 암호화를 거쳐 암호문만 담은 `secure.submit`을
  보냄, 보낸 뒤 카드가 비워짐.
- **흐름 테스트**: 가짜 `BrowserDriver`와 각본대로 움직이는 엔진으로 전체 과정을 돌린다. 가짜 드라이버는 입력하라고
  받은 값을 기록하고, 대화 기록, 화면, DB 행에 그 값이 없는지 확인한다.
- **수동**: 아래 0단계 점검, 그다음 사용자가 Core PC에서 실제 발급 한 번.

## 0단계: 사용자 PC에서 사전 점검 (만들기 전에)

로그인 없이:
1. ego lite: 정부24를 열어 주민등록등본 신청과 간편인증 화면까지 간다. 간편인증 목록과 입력 칸 위치를 기록한다.
2. Aside: `aside repl`이 터미널 없이 stdin으로 스크립트를 받는지, 이미 열린 탭에 붙을 수 있는지.

사용자와 함께 한 번: 실제 간편인증과 발급. 서류를 PDF로 저장할 수 있는지, 출력 단계가 어떤지 확인한다.
진행 안내문은 이 결과를 보고 쓴다.

## 이번 범위 밖

홈택스, 대법원 전자가족관계등록, 건강보험공단 등 다른 사이트. 유료 서류. 공동인증서·금융인증서. 다른 사람 서류(대리
발급). 요청 사이에 신원 정보를 보관하는 것.
