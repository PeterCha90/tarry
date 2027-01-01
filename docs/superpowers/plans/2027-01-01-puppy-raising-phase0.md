# 강아지 키우기 0차 (확인) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 골든두들 한 마리가 PC 투명 창과 폰 화면에서 걷는 것을 실제로 보고, 스펙의 "먼저 확인할 것" 세 질문에 답한다.

**Architecture:** Rigby2D 0.6.2의 재생 코드를 `packages/pet`에 복사해 넣고, 그 위에 `PetPlayer`를 둔다. 강아지는 한 장의 옆모습 그림을 부위로 잘라 만들고, 뼈대와 동작은 `rigby` 명령줄 도구를 부르는 스크립트로 만든다 (편집기 화면을 손으로 조작하지 않는다). PC와 폰에는 개발용 확인 화면만 붙인다.

**Tech Stack:** Rigby2D 0.6.2 (`src/core`, `src/webgl/renderer.js`, `bin/rigby.js`), TypeScript, Vitest, Tauri 2 (투명 창), Expo 58 + `expo-gl`, sharp (그림 자르기).

**Spec:** `docs/superpowers/specs/2027-01-01-puppy-raising-design.md`

## Global Constraints

- Rigby2D 버전은 `v0.6.2`로 고정한다. 복사한 코드는 고치지 않는다.
- Rigby2D의 데모 캐릭터(NILA, Rigbytron, Mammoth, 씬 데모), 이름, 로고, 아이콘은 저장소에 넣지 않는다.
- 복사한 폴더에 `LICENSE-MIT`, `LICENSE-APACHE`, 버전과 출처를 적은 `README.md`를 둔다.
- 강아지는 골든두들 `dog-03` 한 마리다. 다른 강아지 그림은 만들지 않는다.
- 뼈대 이름은 `puppy`, 스킨 이름은 `dog-03`이다.
- 성장 동작 이름은 `age`, 길이는 1초다. 0초가 갓 태어난 비율, 1초가 어른 비율이다.
- 전체 배율은 갓 태어난 강아지 0.6배, 어른 1.0배다.
- 확인 화면은 개발 빌드에서만 열린다. 배포 빌드, 스토어 제출, 서버 변경은 없다.
- 이 단계에서는 DB, 돌봄 규칙, 집 화면을 만들지 않는다.
- 커밋은 이 작업 브랜치 안에서만 한다. main에 합치지 않는다.

## Review Focus

- 그림 파일이 없거나 깨졌을 때: `PetPlayer.load`가 어떤 파일이 문제인지 담은 오류를 던지고, 화면은 빈 캔버스로 남는다. (Task 1)
- 없는 동작이나 스킨 이름을 넘겼을 때: 조용히 무시하지 않고 오류를 던진다. (Task 1)
- 성장 값이 0보다 작거나 1보다 클 때: 0과 1 사이로 자른다. (Task 1)
- 화면 폭이 강아지보다 좁을 때: 걷지 않고 가운데 서 있는다. (Task 4)
- 프레임 간격이 크게 튈 때 (창이 가려졌다 돌아옴): 한 프레임에 0.1초 넘게 진행하지 않는다. (Task 1)

---

### Task 0: 작업 기반 정리

**Files:**
- Modify: `.gitignore`

- [ ] **Step 1:** 지금 브랜치 `refactor/remove-ai`의 AI 제거 변경을 하나의 커밋으로 묶는다 (사용자가 커밋을 허락한 뒤). 메시지: `Remove the AI assistant: chat, engines, memory, wiki, Gmail, runtime`.
- [ ] **Step 2:** 그 위에서 `feat/puppy-phase0` 브랜치를 만든다.
- [ ] **Step 3:** `.gitignore`에 `/.cache/`를 더한다.
- [ ] **Step 4:** 스펙과 이 계획 파일을 커밋한다.

### Task 1: `packages/pet` 재생 패키지

**Files:**
- Create: `packages/pet/package.json` (`@tarry/pet`, `type: module`, 빌드는 다른 패키지와 같은 `tsc` 방식)
- Create: `packages/pet/vendor/rigby2d/core/**`, `packages/pet/vendor/rigby2d/webgl/renderer.js`, `LICENSE-MIT`, `LICENSE-APACHE`, `README.md`
- Create: `packages/pet/scripts/vendor-rigby2d.mjs`
- Create: `packages/pet/src/player.ts`, `packages/pet/src/index.ts`
- Test: `packages/pet/src/player.test.ts`, `packages/pet/test/fixtures/tiny.json`, `tiny.atlas`

**Interfaces:**
- Produces:

```ts
export interface PetAssets { skeleton: Uint8Array | string; atlas: string }
export interface PetPlayerOptions { skin: string; growth: number }
export class PetPlayer {
  static load(assets: PetAssets, options: PetPlayerOptions): PetPlayer; // throws PetLoadError
  play(animation: string, loop: boolean, crossfade?: number): void;     // throws on unknown name
  setGrowth(value: number): void;                                       // clamped to 0..1
  readonly scale: number;                                               // 0.6 + 0.4 * growth
  update(dtSeconds: number): void;                                      // dt clamped to 0.1
  quads(): PetQuad[];                                                   // for renderers without WebGL
  readonly skeleton: unknown; readonly pose: unknown;                   // handed to the WebGL renderer
  readonly animations: readonly string[]; readonly skins: readonly string[];
}
export class PetLoadError extends Error { readonly part: 'skeleton' | 'atlas' | 'skin' }
export { WebGLRenderer, parseAtlas } from '../vendor/rigby2d/...';
```

- [ ] **Step 1:** `vendor-rigby2d.mjs`를 쓴다. `v0.6.2` 태그를 `.cache/rigby2d`에 얕게 받고(이미 있으면 건너뜀), `src/core`와 `src/webgl/renderer.js`, 라이선스 두 개를 복사하고, `README.md`에 태그와 커밋 해시를 적는다. 실행해서 복사한다.
- [ ] **Step 2:** `tiny.json`과 `tiny.atlas`를 만든다: 뼈 둘(`root`, `head`), 스킨 `dog-03`, 동작 `walk`(1초, 반복), 동작 `age`(1초, `head`의 배율이 1.6에서 1.0). 그림은 쓰지 않는다.
- [ ] **Step 3:** 실패하는 테스트를 쓴다.

```ts
test('loads and advances an animation', () => {
  const p = PetPlayer.load(tiny, { skin: 'dog-03', growth: 0 });
  expect(p.animations).toEqual(expect.arrayContaining(['walk', 'age']));
  p.play('walk', true); p.update(0.25);
  expect(headRotation(p)).not.toBe(0);
});
test('growth poses the age animation and sets scale', () => {
  const p = PetPlayer.load(tiny, { skin: 'dog-03', growth: 0 });
  expect(p.scale).toBeCloseTo(0.6); expect(headScale(p)).toBeCloseTo(1.6);
  p.setGrowth(1); p.update(0);
  expect(p.scale).toBeCloseTo(1.0); expect(headScale(p)).toBeCloseTo(1.0);
});
test('growth is clamped', () => { /* setGrowth(-1) -> scale 0.6, setGrowth(7) -> scale 1.0 */ });
test('unknown animation throws', () => { expect(() => p.play('fly', true)).toThrow(/fly/); });
test('unknown skin throws PetLoadError with part "skin"', () => {});
test('broken skeleton throws PetLoadError with part "skeleton"', () => {});
test('a long frame advances at most 0.1 s', () => { /* update(5) equals update(0.1) */ });
```

- [ ] **Step 4:** `pnpm --filter @tarry/pet test`로 실패를 확인한다.
- [ ] **Step 5:** `player.ts`를 쓴다. `age`는 트랙 1에 올려 재생을 멈춘 채 `growth`초 위치에 고정하고, 다른 동작은 트랙 0에서 돈다. Rigby2D의 `readSkeletonJson`, `readSkeletonBinary`, `Pose`, `AnimationState`를 쓴다.
- [ ] **Step 6:** 테스트 통과를 확인하고, `pnpm -r typecheck`가 깨지지 않는지 본다.
- [ ] **Step 7:** 커밋한다.

### Task 2: 골든두들 옆모습 그림과 부위 자르기

**Files:**
- Create: `art/pet/dog-03/source.png` (옆모습 전체 그림, 투명 배경, 2048px)
- Create: `art/pet/dog-03/parts.json`
- Create: `packages/pet/scripts/cut-parts.mjs`
- Create: `art/pet/dog-03/layers/*.png` (스크립트가 만든다)
- Test: `packages/pet/scripts/cut-parts.test.mjs`

**Interfaces:**
- Produces: 같은 크기의 레이어 PNG 16개. 이름은 `head`, `muzzle`, `eye_open`, `eye_closed`, `ear_l`, `ear_r`, `body`, `thigh_fl`, `shin_fl`, `thigh_fr`, `shin_fr`, `thigh_bl`, `shin_bl`, `thigh_br`, `shin_br`, `tail`.
- `parts.json`: `{ "canvas": [w, h], "parts": { "<name>": { "polygon": [[x, y], ...], "z": number } } }`. 좌표는 원본 그림의 픽셀이다.

- [ ] **Step 1:** 원본 그림을 만든다. `apps/pc/src/assets/dogs/dog-03.webp`를 화풍 기준으로 넘겨서, 오른쪽을 보고 네 다리가 모두 보이게 서 있는 골든두들 전신을 그린다. 다리는 서로 겹치지 않게, 꼬리는 몸에서 떨어지게, 배경은 단색으로. 이미지 생성 도구를 쓰고, 배경을 지워 투명 PNG로 저장한다. 결과를 눈으로 보고, 다리가 붙어 있거나 화풍이 다르면 다시 만든다 (최대 5번).
- [ ] **Step 2:** 실패하는 테스트를 쓴다: `cutParts(source, parts)`가 부위마다 캔버스와 같은 크기의 PNG를 돌려주고, 다각형 밖의 픽셀은 투명하고, 이름 16개가 모두 있고, 다각형이 캔버스를 벗어나면 오류를 던진다.
- [ ] **Step 3:** `cut-parts.mjs`를 쓴다 (sharp). 다각형 가장자리는 6px 깃털 처리한다.
- [ ] **Step 4:** `parts.json`을 쓴다. 관절마다 두 부위의 다각형이 관절 둘레로 지름 약 1.5배만큼 겹치게 잡는다. 뒤쪽 다리(`_bl`, `_br`)는 그림에 하나씩만 보이면 앞쪽 다리를 복사해 어둡게(밝기 0.8) 만든다.
- [ ] **Step 5:** 스크립트를 돌려 레이어를 만들고, 모든 레이어를 `z` 순서로 겹친 그림이 원본과 같아 보이는지 확인한다.
- [ ] **Step 6:** 커밋한다.

### Task 3: 뼈대, 걷기, 성장 동작

**Files:**
- Create: `art/pet/rig.json` (뼈 위치와 부모, 부위와 뼈의 짝)
- Create: `art/pet/animations.json` (`idle`, `walk`, `age`의 키)
- Create: `packages/pet/scripts/build-rig.mjs`
- Create: `art/pet/puppy.rigby` (스크립트가 만든다)
- Create: `packages/pet/assets/puppy.skel`, `puppy.atlas`, `puppy.png` (스크립트가 만든다)
- Modify: `packages/pet/package.json` (`"pet:build": "node scripts/cut-parts.mjs && node scripts/build-rig.mjs"`)
- Test: `packages/pet/src/assets.test.ts`

**Interfaces:**
- Consumes: Task 2의 레이어 PNG, Task 1의 `PetPlayer`.
- Produces: `packages/pet/assets/puppy.{skel,atlas,png}`. 뼈: `root`, `hip`, `chest`, `neck`, `head`, `muzzle`, `ear_l`, `ear_r`, `thigh_*`, `shin_*` (네 다리), `tail_1`, `tail_2`, `tail_3`. 동작: `idle`(2초, 반복), `walk`(0.8초, 반복), `age`(1초). 스킨: `dog-03`.

- [ ] **Step 1:** `.cache/rigby2d`에서 `npm install`을 하고, `node bin/rigby.js tools --json`으로 도구 이름과 인자를 확인한다. 쓸 것: PNG 레이어 가져오기, 뼈 더하기, 슬롯을 뼈에 붙이기, 메시 만들기와 가중치, 동작 만들기, 키 넣기, 물리 제약 더하기, 스킨 만들기, 내보내기, 검사.
- [ ] **Step 2:** 실패하는 테스트를 쓴다.

```ts
test('exported puppy loads with the agreed names', () => {
  const p = PetPlayer.load(readAssets(), { skin: 'dog-03', growth: 0.5 });
  expect(p.skins).toContain('dog-03');
  expect(p.animations).toEqual(expect.arrayContaining(['idle', 'walk', 'age']));
});
test('a newborn has a bigger head and shorter legs than an adult', () => {
  // headHeight / bodyLength and legLength / bodyLength at growth 0 vs 1
});
test('walk moves all four feet and returns to its start after one loop', () => {});
```

- [ ] **Step 3:** `rig.json`을 쓴다. 관절 위치는 `parts.json`의 겹친 자리 가운데다.
- [ ] **Step 4:** `build-rig.mjs`를 쓴다. 매번 처음부터 다시 만든다 (`puppy.rigby`를 지우고 시작). 순서: 레이어 가져오기 → 뼈 → 부위 붙이기 → 몸통과 꼬리는 메시로 → 꼬리 세 마디와 귀에 물리 제약 → 스킨 `dog-03` → 동작 → `rigby validate` → `rigby export`.
- [ ] **Step 5:** `animations.json`을 쓴다.
  - `walk`: 대각선 다리가 같이 움직이는 네발 걸음. 허벅지 앞뒤 25도, 정강이는 들어 올릴 때 35도 굽힘, 가슴과 엉덩이가 위아래 4px, 머리 끄덕임 3도.
  - `idle`: 가슴 배율 1.00에서 1.02로 숨쉬기, 1.6초에 눈 감기 0.12초.
  - `age` 0초 값: 머리 배율 1.45, 다리 길이 배율 0.6, 몸통 길이 배율 0.8, 주둥이 길이 배율 0.75. 1초에서 모두 1.0.
- [ ] **Step 6:** `pnpm --filter @tarry/pet pet:build`를 돌리고 테스트 통과를 확인한다.
- [ ] **Step 7:** 커밋한다.

### Task 4: PC 확인 화면 (투명 창에서 걷기)

**Files:**
- Create: `apps/pc/src/pet/PetCanvas.tsx`
- Create: `apps/pc/src/pet/walker.ts`
- Create: `apps/pc/src/pet/PetSpikeWindow.tsx`, `apps/pc/pet-spike.html`
- Modify: `apps/pc/vite.config.ts` (두 번째 입력 `pet-spike.html`)
- Modify: `apps/pc/src-tauri/src/lib.rs`, `apps/pc/src-tauri/src/commands.rs` (명령 `pet_spike_open`, 디버그 빌드에서만 등록)
- Modify: `apps/pc/src-tauri/tauri.conf.json` (`app.macOSPrivateApi: true`), `apps/pc/src-tauri/Cargo.toml` (`tauri`의 `macos-private-api` 기능)
- Modify: `apps/pc/package.json` (`@tarry/pet` 의존성)
- Test: `apps/pc/src/pet/walker.test.ts`

**Interfaces:**
- Consumes: `PetPlayer`, `WebGLRenderer`, `parseAtlas` (Task 1), `packages/pet/assets/*` (Task 3).
- Produces:

```ts
export interface WalkerState { x: number; dir: 1 | -1; mode: 'walk' | 'idle'; until: number }
export function stepWalker(s: WalkerState, dt: number, area: { width: number }, petWidth: number, rand: () => number): WalkerState;
// speed 40 px/s * scale; turns at the edges; walks 4..9 s then idles 2..5 s
export function PetCanvas(props: { player: PetPlayer; width: number; height: number; flip: boolean }): JSX.Element;
```

- [ ] **Step 1:** `walker.test.ts`를 쓴다: 오른쪽 끝에서 방향이 바뀐다, 왼쪽 끝에서도 같다, 걷는 시간이 끝나면 `idle`이 된다, `area.width < petWidth`면 가운데에서 `idle`로 남는다, `dt`가 0이면 그대로다.
- [ ] **Step 2:** 실패를 확인하고 `walker.ts`를 쓴 뒤 통과를 확인한다.
- [ ] **Step 3:** `PetCanvas.tsx`를 쓴다. 투명한 WebGL 캔버스(`alpha: true`, `premultipliedAlpha: true`)에 매 프레임 그린다. 창이 보이지 않으면 멈춘다.
- [ ] **Step 4:** `pet_spike_open` 명령을 쓴다. 창 옵션: 투명, 테두리 없음, 항상 위, 작업 표시줄에 숨김, 그림자 없음, 크기 조절 불가, 크기 170x170, URL `pet-spike.html`. 주 모니터의 작업 영역을 읽어 돌려준다.
- [ ] **Step 5:** `PetSpikeWindow.tsx`를 쓴다. `stepWalker`로 위치를 정하고, 프레임마다 창을 작업 영역 아래쪽 가장자리에 맞춰 옮긴다. `mode`가 바뀔 때 `player.play('walk' | 'idle', true, 0.2)`를 부른다. 키 `1`부터 `5`까지로 성장 값 0, 0.25, 0.5, 0.75, 1을 바꾼다.
- [ ] **Step 6:** `pnpm tauri dev`로 띄우고, 개발자 콘솔에서 명령을 불러 창을 연다. 화면을 찍어 확인한다: 배경이 투명한가, 다른 창 위에 있는가, 강아지 밖을 누르면 뒤의 앱이 눌리는가, 걷기가 자연스러운가, 성장 값 다섯 단계가 어떻게 보이는가. 찍은 그림을 `docs/superpowers/notes/puppy-phase0/`에 둔다.
- [ ] **Step 7:** 배포 빌드 설정에 이 창과 명령이 들어가지 않는지 확인하고 (`cargo check --release`), 커밋한다.

### Task 5: 폰 확인 화면

**Files:**
- Modify: `apps/mobile/package.json` (`expo-gl`, `@tarry/pet`)
- Create: `apps/mobile/src/features/pet/PetGLView.tsx`
- Create: `apps/mobile/src/app/pet-spike.tsx` (`__DEV__`에서만 열림)
- Modify: `apps/mobile/metro.config.js` (`.skel`, `.atlas`를 자산 확장자에 더함)
- Test: `apps/mobile/src/features/pet/PetGLView.test.tsx`

**Interfaces:**
- Consumes: `PetPlayer`, `WebGLRenderer`, `parseAtlas`, 내보낸 자산.
- Produces: `PetGLView(props: { player: PetPlayer; style?: ViewStyle })`.

- [ ] **Step 1:** `expo-gl`을 설치하고 `expo prebuild --platform ios`로 iOS 폴더를 다시 만든다.
- [ ] **Step 2:** 테스트를 쓴다 (`expo-gl`은 대역): 화면이 붙으면 `player.update`가 프레임마다 불리고, 화면이 떨어지면 멈춘다.
- [ ] **Step 3:** `PetGLView.tsx`를 쓴다. `GLView`의 `onContextCreate`가 주는 `gl`을 `WebGLRenderer`에 넘기고, 프레임 끝에 `gl.endFrameEXP()`를 부른다. 그림은 `expo-asset`으로 받아 텍스처로 올린다.
- [ ] **Step 4:** `pet-spike.tsx`를 쓴다: 가운데에서 `walk`를 반복하고, 아래에 성장 값 다섯 단계 버튼과 초당 프레임 수를 보여 준다.
- [ ] **Step 5:** iOS 시뮬레이터에서 띄워 화면을 찍고, 초당 프레임 수를 적는다. `WebGLRenderer`가 `expo-gl`에서 돌지 않으면 무엇이 없는지(확장, 함수 이름)를 적고, `player.quads()`를 `GLView`에 직접 그리는 최소 그리기 코드로 한 번 더 시도한다. 그것도 안 되면 `react-native-skia`가 필요하다고 기록하고 멈춘다.
- [ ] **Step 6:** 커밋한다.

### Task 6: 결과 정리

**Files:**
- Create: `docs/superpowers/notes/puppy-phase0/findings.md`
- Modify: `docs/superpowers/specs/2027-01-01-puppy-raising-design.md` ("먼저 확인할 것" 표에 답을 적는다)

- [ ] **Step 1:** 세 질문마다 답(된다, 조건부로 된다, 안 된다)과 근거 그림을 적는다: 부위로 자른 그림의 관절, 네발 뼈대의 걷기, 폰에서 그리기와 초당 프레임 수.
- [ ] **Step 2:** 1차로 넘어가기 전에 바꿔야 할 것을 적는다 (화풍, 부위 수, 그리기 방식, Rigby2D 도구의 한계).
- [ ] **Step 3:** 전체 검사를 돌린다: `pnpm -r typecheck`, `pnpm --filter "./packages/*" test`, PC와 모바일 테스트, `cargo check`.
- [ ] **Step 4:** 커밋하고, 사용자에게 그림과 함께 결과를 보고한다. 1차 계획은 이 결과를 본 뒤에 쓴다.
