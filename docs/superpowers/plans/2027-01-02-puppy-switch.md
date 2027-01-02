# Plan P: the puppy as a product feature (switch, home, saved state)

> **For agentic workers:** use superpowers:subagent-driven-development. Run the tasks of one wave in parallel, each in its own worktree, and merge the wave before the next one starts. Steps are checkboxes.

**Goal:** In the installed app on macOS, Windows, iOS and Android, a person can turn the puppy on and off, visit its home, and find it as they left it.

**Architecture:** The care rules become one pure module in `packages/shared`, used by both apps and mirrored by two Postgres functions. A `PetKeeper` in `packages/client` stores the record on the device while `petSync` is off and through the server when it is on, so the apps do not know which. On the PC the main window is the only one with an account; the dog's window receives a small "look" and reports what was done.

**Tech stack:** pnpm 11, Node 24, TypeScript, three 0.183.2, Tauri 2 + React 19 + Vite + vitest, Expo 58 / RN 0.88 + jest, Supabase Postgres + pgTAP, Rust.

**Spec:** `docs/superpowers/specs/2027-01-02-puppy-product-and-shop-design.md` (copy it there from `/tmp/tarry-puppy-product/` in the first commit). Base: `main` at or after `d0537b0`. Line numbers below are those of 342c719.

## Global constraints

- Flags: `SHIPPED_FLAGS = { petSync: false, gems: false, paidGems: false }`. No task in this plan sets one to `true`.
- With all flags off, no code path may call `pet_care`, `pet_import` or read `pets`, and `pets` is not in the realtime subscription.
- Switch default (owner, 2027-01-02: the dog is for the real service, not a hidden option): ON on macOS, iOS and Android, OFF on Windows until a person has seen it run on a real Windows PC. One constant per app holds the per-platform default (`PET_DEFAULT_ON`), used only when the key below has never been written. Keys: PC localStorage `tarry.pet.desktop` (`'1'`/`'0'`), phone SecureStore `tarry.pet.prefs`. Neither is synced, neither is cleared by sign-out.
- Record key on both apps: `tarry.pet.record.<userId>`.
- Rules: start fullness 60, mood 50, treats 3. Meal once a day sets fullness 100. Treat +10 fullness, +15 mood. Play +40 mood. Fullness falls 100 in 24 h, mood 100 in 48 h, never below 0. Treats are topped up to 3 on a new day. Care day = meal and play on the same local day, counted once. Scale `0.6 + 0.4 * min(1, careDays / 180)`.
- Phone floor: 72 pt, on tabs `todo`, `bookmark`, `calendar`, `archive` only.
- PC floor: `Math.round(160 * scale)` px.
- Window label `pet`, page `pet.html`, size 170 x 170.
- One model in every bundle: `packages/pet/assets/3d/dog-v2.glb` (4,031,364 bytes). No `.atlas`, no `.skel`, no `puppy.json`, no `dog.glb`.
- Every new string exists in ko and en. Every new screen works in mock mode (`VITE_TARRY_MOCK=1`, `EXPO_PUBLIC_TARRY_MOCK=1`).
- Migration prefix `20270103000001`; additive only; released apps keep working. Do not push it to production in this plan.
- Commits end with the trailer of the model that wrote them (for example `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`).
- Gate: `pnpm build:packages && pnpm --filter @tarry/relay run build && pnpm typecheck`; `pnpm -r --no-bail --workspace-concurrency=1 test`; `pnpm --filter ./apps/pc run test:rust`; `supabase db reset && supabase test db`.

## Review focus

| # | What bites a user | Pinned by |
|---|-------------------|-----------|
| 1 | Flags off, yet the app subscribes to `pets`, a table production does not have; the shared channel fails over and over and chat stops updating | Task 6, `watchedTables` test |
| 2 | The dog covers a bottom control (notepad chat button, its open panel, any future one) | Task 8, floor test on all tabs; Task 11, `floorOverlap` |
| 3 | The switch forgets its value after restart, or sign-out turns it off or on | Task 8 and Task 9 restart tests |
| 4 | With the dog's window visible, clicking the Dock icon no longer brings Tarry back, or closing the dog only hides it and it runs on unseen | Task 3, `hides_on_close` and `should_show_main` tests |
| 5 | Two quick taps, two devices, or a day change count a care day twice or lose saved days | Task 1, 2 and 6 tests |

## Waves

| Wave | Tasks (parallel) | Suggested agent, model |
|------|------------------|------------------------|
| 1 | 1 shared rules; 2 database; 3 Rust window; 4 notices and bundle check; 5 phone: one model, no 2D | 1 general-purpose, haiku. 2 general-purpose, sonnet. 3 general-purpose, sonnet. 4 general-purpose, haiku. 5 Minimal Change Engineer, sonnet |
| 2 | 6 client api and keeper; 7 PC dog window; 8 phone switch and floor | 6 general-purpose, sonnet. 7 Frontend Developer, sonnet. 8 Frontend Developer, sonnet |
| 3 | 9 PC data, switch, settings; 10 phone data, home | Frontend Developer, sonnet |
| 4 | 11 PC home, side menu, floor, licences; 12 phone licences | 11 Frontend Developer, sonnet. 12 haiku |
| 5 | 13 gate and checks by hand | main session |

Files edited by more than one task, always in different waves: `apps/mobile/src/state/app.ts` (8, 10), `apps/mobile/src/app/_layout.tsx` (5, 8, 12), `apps/mobile/src/app/(tabs)/settings.tsx` (10, 12), `apps/mobile/src/i18n/*` (10, 12), `apps/pc/src/i18n/*` (7, 9, 11), `apps/pc/src/screens/settings/SettingsScreen.tsx` (9, 11), `apps/mobile/src/features/pet/{PetHomeScreen,Pet3DGLView}.tsx` (5, 8, 10), `PetWalkStrip.tsx` (8, 10), `apps/pc/src/app/App.tsx` (9, 11).

---

## Wave 1

### Task 1: care rules and release flags in `packages/shared`

**Files**
- Create: `packages/shared/src/pet.ts`, `packages/shared/src/pet.test.ts`, `packages/shared/src/release.ts`, `packages/shared/src/release.test.ts`
- Modify: `packages/shared/src/index.ts`

**Interfaces.** Consumes nothing. Produces:

```ts
// release.ts
export interface ReleaseFlags { petSync: boolean; gems: boolean; paidGems: boolean }
/** What ships. Turned on by a pull request, never by a date. */
export const SHIPPED_FLAGS: Readonly<ReleaseFlags>;
/** Mock data and tests. */
export const ALL_FLAGS: Readonly<ReleaseFlags>;

// pet.ts
export const PET_PRESET_ID = 'dog-03';
export const PET_ADULT_DAYS = 180;
export const PET_DAILY_TREATS = 3;
export type PetAction = 'feed' | 'treat' | 'play';
export interface PetRecord {
  presetId: string; bornOn: string; careDays: number;
  lastCareDay: string | null; fedOn: string | null; playedOn: string | null;
  /** 0 to 100 as they were at `stateAt` (ISO). */
  fullness: number; mood: number; stateAt: string;
  treats: number; treatsOn: string | null;
}
export interface PetView { fullness: number; mood: number; treats: number; careDays: number; fed: boolean; played: boolean; growth: number; scale: number }
export function localDay(at: Date): string;                       // YYYY-MM-DD in the device's zone
export function newPet(presetId: string, now: Date): PetRecord;
export function petView(record: PetRecord, now: Date): PetView;    // fullness and mood are whole numbers
export function applyCare(record: PetRecord, action: PetAction, now: Date): PetRecord; // the same object when refused
export function feedChoice(view: PetView): 'feed' | 'treat' | null;
export function growthScale(growth: number): number;
```

- [ ] Write the failing tests:

```ts
const at = (d: string) => new Date(`${d}:00`); // local time, e.g. at('2027-01-10T09:00')
const born = newPet(PET_PRESET_ID, at('2027-01-10T09:00'));

it('starts as the design says', () => {
  expect(petView(born, at('2027-01-10T09:00'))).toEqual({ fullness: 60, mood: 50, treats: 3, careDays: 0, fed: false, played: false, growth: 0, scale: 0.6 });
});
it('a second meal on one day changes nothing and returns the same object', () => {
  const fed = applyCare(born, 'feed', at('2027-01-10T09:00'));
  expect(fed.fullness).toBe(100);
  expect(applyCare(fed, 'feed', at('2027-01-10T20:00'))).toBe(fed);
});
it('fullness is gone in 24 hours and mood in 48, never below 0', () => {
  const full = { ...born, fullness: 100, mood: 100 };
  expect(petView(full, at('2027-01-10T21:00'))).toMatchObject({ fullness: 50, mood: 75 });
  expect(petView(full, at('2027-01-20T09:00'))).toMatchObject({ fullness: 0, mood: 0 });
});
it('a clock set back does not raise the values', () => {
  expect(petView({ ...born, fullness: 40 }, at('2027-01-09T09:00')).fullness).toBe(40);
});
it('counts one care day, when the second kind of care is done, in either order', () => {
  const day = at('2027-01-10T09:00');
  for (const order of [['feed', 'play'], ['play', 'feed']] as const) {
    const first = applyCare(born, order[0], day);
    expect(first.careDays).toBe(0);
    const both = applyCare(first, order[1], day);
    expect(both).toMatchObject({ careDays: 1, lastCareDay: '2027-01-10' });
    expect(applyCare(both, 'play', day).careDays).toBe(1);
  }
});
it('a meal before midnight and play after it are not a care day', () => {
  const fed = applyCare(born, 'feed', at('2027-01-10T23:59'));
  expect(applyCare(fed, 'play', at('2027-01-11T00:01')).careDays).toBe(0);
});
it('treats run out, and are three again the next day', () => {
  let r = born;
  for (let i = 0; i < 3; i++) r = applyCare(r, 'treat', at('2027-01-10T09:00'));
  expect(applyCare(r, 'treat', at('2027-01-10T10:00'))).toBe(r);
  expect(petView(r, at('2027-01-11T09:00')).treats).toBe(3);
});
it('feed gives the meal, then a treat, then nothing', () => {
  const v = petView(born, at('2027-01-10T09:00'));
  expect([feedChoice(v), feedChoice({ ...v, fed: true }), feedChoice({ ...v, fed: true, treats: 0 })]).toEqual(['feed', 'treat', null]);
});
it('is grown after 180 care days and stays that size', () => {
  expect(petView({ ...born, careDays: 90 }, at('2027-01-10T09:00')).scale).toBeCloseTo(0.8);
  expect(petView({ ...born, careDays: 400 }, at('2027-01-10T09:00')).scale).toBe(1);
});
// release.test.ts
it('a later stage needs the earlier ones', () => {
  for (const f of [SHIPPED_FLAGS, ALL_FLAGS]) {
    if (f.gems) expect(f.petSync).toBe(true);
    if (f.paidGems) expect(f.gems).toBe(true);
  }
  expect(Object.values(ALL_FLAGS).every(Boolean)).toBe(true);
});
```

- [ ] `pnpm --filter @tarry/shared test` fails: modules missing.
- [ ] Implement the signatures, export both modules from `index.ts`. `pet.ts` and `release.ts` import nothing.
- [ ] Test passes. Commit `feat(shared): the puppy's care rules and the release flags`.

### Task 2: the `pets` table

**Files**
- Create: `supabase/migrations/20270103000001_pets.sql`, `supabase/tests/25_pets.sql`
- Modify: `packages/shared/src/database.types.ts` (generated)

**Interfaces.** Consumes nothing. Produces the table exactly as in the spec ("P: `20270103000001_pets.sql`"), and:

```sql
public.pet_day_ok(p_local_day date) returns boolean                       -- stable; no grants to anon/authenticated
public.pet_care(p_preset_id text, p_action text, p_local_day date) returns public.pets
public.pet_import(p_preset_id text, p_born_on date, p_care_days integer, p_last_care_day date, p_fed_on date, p_played_on date) returns public.pets
```

Rules the tests cannot show: all three are `security definer set search_path = ''`; the user is `auth.uid()` (raise `not_authenticated` when null); `pet_care` inserts the row if missing (`on conflict do nothing`), then `select ... for update`, and reads `clock_timestamp()` after the lock (pattern: `supabase/migrations/20270101000003_bookmark_preview_limit.sql:11`). The day window is from `(clock_timestamp() at time zone 'UTC' - interval '12 hours')::date` to `(... + interval '14 hours')::date`. `pet_import` caps care days at `p_last_care_day - greatest(p_born_on, '2027-01-01') + 1` and at 0 when `p_last_care_day` is null, lifts `born_on` to at least `2027-01-01`, refuses a future last day, and on conflict keeps the greater `care_days`, `last_care_day`, `fed_on`, `played_on` and the earlier `born_on`. RLS: owner may select; no insert, update or delete policy or grant. Add the table to `supabase_realtime` with `replica identity full`, as `20261210000001_notepad.sql` does.

- [ ] Write `25_pets.sql` (use `begin; select plan(20); ... rollback;`, users as in `24_storage_origin.sql:4`). Assertions:

```sql
-- today, as the function sees it
\set today '((clock_timestamp() at time zone ''UTC'')::date)'
select is((select (public.pet_care('dog-03','feed', :today)).fullness), 100::real, 'the meal fills it');
select is((select care_days from public.pets), 0, 'a meal alone is no care day');
select is((select (public.pet_care('dog-03','play', :today)).care_days), 1, 'meal and play are one');
select is((select (public.pet_care('dog-03','play', :today)).care_days), 1, 'and only one');
select is((select (public.pet_care('dog-03','treat', :today)).treats), 2, 'a treat is used');
select public.pet_care('dog-03','treat', :today); select public.pet_care('dog-03','treat', :today);
select is((select (public.pet_care('dog-03','treat', :today)).treats), 0, 'no treat, no change, no error');
select throws_ok(format($$select public.pet_care('dog-03','play', %L::date)$$, :today + 2), 'P0001', 'invalid_day');
select throws_ok(format($$select public.pet_care('dog-03','play', %L::date)$$, :today - 2), 'P0001', 'invalid_day');
select throws_ok(format($$select public.pet_care('dog-03','dance', %L::date)$$, :today), 'P0001', 'invalid_action');
select throws_ok($$insert into public.pets (user_id, preset_id, born_on) values (auth.uid(), 'dog-04', now()::date)$$, '42501');
select throws_ok($$update public.pets set care_days = 180$$, '42501');
-- import: the greater count wins, twice is the same, more days than have passed are cut
select is((select (public.pet_import('dog-03', '2027-01-01', 3, '2027-01-04', null, null)).care_days), 3);
select is((select (public.pet_import('dog-03', '2027-01-01', 3, '2027-01-04', null, null)).care_days), 3);
select is((select (public.pet_import('dog-03', '2027-01-01', 1, '2027-01-04', null, null)).care_days), 3);
select is((select (public.pet_import('dog-05', '2020-01-01', 180, '2027-01-04', null, null)).care_days), 4);
-- user B sees nothing; anon may not call
```

  Also assert decay: as the owner role set `state_at = clock_timestamp() - interval '12 hours', fullness = 100, treats_on = :today`, then a treat gives `fullness` 60. Also assert that `pets` is in `pg_publication_tables` and that deleting the auth user deletes the row.
- [ ] `supabase db reset && supabase test db` fails on the missing function.
- [ ] Write the migration. Run again: all pass.
- [ ] `supabase gen types typescript --local > packages/shared/src/database.types.ts`; `pnpm --filter @tarry/shared test` passes.
- [ ] Commit `feat(db): the puppy's record, written only by its functions`.

### Task 3: the dog's window in Rust, for release builds

**Files**
- Create: `apps/pc/src-tauri/src/pet/mod.rs`, `pet/macos.rs`, `pet/windows.rs`, `pet/other.rs`, `apps/pc/src-tauri/capabilities/pet.json`
- Move: `apps/pc/src-tauri/src/window_rects.rs` to `apps/pc/src-tauri/src/pet/rects.rs`
- Modify: `apps/pc/src-tauri/src/lib.rs`, `apps/pc/src-tauri/src/commands.rs` (remove lines 526-620), `apps/pc/src-tauri/Cargo.toml`
- Delete: `apps/pc/src-tauri/capabilities/pet-spike.json`

**Interfaces.** Consumes nothing. Produces:

```rust
pub const LABEL: &str = "pet";
#[derive(serde::Serialize, Clone)]
pub struct PetArea { pub x: f64, pub y: f64, pub width: f64, pub height: f64, /** other windows can be stood on */ pub perches: bool }
#[tauri::command(async)] pub fn pet_open(app: AppHandle) -> Result<PetArea>;   // opens once; a second call only answers
#[tauri::command(async)] pub fn pet_close(app: AppHandle) -> Result<()>;       // destroy(), not close()
#[tauri::command]        pub fn pet_area(app: AppHandle) -> Result<PetArea>;
#[tauri::command]        pub fn pet_frame(window: WebviewWindow, x: f64, y: f64, width: f64, height: f64) -> Result<()>;
#[tauri::command(async)] pub fn pet_window_rects() -> Vec<WindowRect>;          // WindowRect gains `own: bool`
#[tauri::command(async)] pub fn pet_hidden_by_app() -> bool;                    // a full-screen app is in front (Windows)
pub fn hides_on_close(label: &str) -> bool;            // false for LABEL
pub fn should_show_main(main_visible: bool) -> bool;   // !main_visible
/// (x, y, width, height) in physical px; the lower edge is rounded, not the height.
pub fn physical_frame(x: f64, y: f64, width: f64, height: f64, scale: f64) -> (i32, i32, i32, i32);
/// QUNS_BUSY 2, QUNS_RUNNING_D3D_FULL_SCREEN 3, QUNS_PRESENTATION_MODE 4
pub fn covers_screen(notification_state: i32) -> bool;
```

Platform files each export exactly `set_frame(window, x, y, width, height) -> Result<()>`, `hidden_by_app() -> bool`, `const PERCHES: bool`. **Every `#[cfg(windows)]` line of this feature is in `pet/windows.rs` and the one `mod` line that picks it.**

- [ ] Write failing tests in `pet/mod.rs` and `pet/rects.rs`:

```rust
#[test] fn only_the_dog_closes_for_good() { assert!(hides_on_close("main")); assert!(!hides_on_close("pet")); }
#[test] fn the_dock_brings_tarry_back_while_the_dog_is_out() { assert!(should_show_main(false)); assert!(!should_show_main(true)); }
#[test] fn the_floor_stays_on_one_pixel_at_any_scale() {
    for scale in [1.0, 1.25, 1.5, 1.75, 2.0] {
        let (_, y, _, h) = physical_frame(10.0, 700.0, 170.0, 170.0, scale);
        let (_, y2, _, h2) = physical_frame(10.0, 450.0, 620.0, 420.0, scale);
        assert_eq!(y + h, y2 + h2);
    }
}
#[test] fn hides_for_games_and_slides_only() {
    assert_eq!((0..8).filter(|s| covers_screen(*s)).collect::<Vec<_>>(), [2, 3, 4]);
}
// rects.rs: replaces the own-pid part of `keeps_other_apps_normal_windows_front_to_back`
#[test] fn our_main_window_is_listed_as_ours_and_the_dog_is_not() {
    // own pid, layer 0 -> own: true. own pid, another layer (the dog is always on top) -> left out.
}
```

- [ ] `pnpm --filter ./apps/pc run test:rust` fails.
- [ ] Implement. `pet_open` keeps every builder option of `open_pet_spike` (`commands.rs:567-588`) with title `Tarry` and page `pet.html`. Drop the `TARRY_PET_SPIKE*` variables. On macOS `set_frame` is the block at `commands.rs:598-613`. On Windows it is one `SetWindowPos(hwnd, None, ..., SWP_NOZORDER | SWP_NOACTIVATE)` with `physical_frame`; `hidden_by_app` is `SHQueryUserNotificationState`. Add to `windows` in `Cargo.toml` the features `Win32_UI_WindowsAndMessaging` and `Win32_UI_Shell`, same pinned version.
- [ ] `lib.rs`: remove every `cfg(debug_assertions)` of the pet; `CloseRequested` hides only when `hides_on_close(window.label())`, otherwise it does nothing and the window closes; `Reopen { .. }` shows main when `should_show_main(main.is_visible())`.
- [ ] `capabilities/pet.json`: windows `["pet"]`, the seven permissions of `pet-spike.json` plus `core:event:allow-emit-to`.
- [ ] `pnpm --filter ./apps/pc run test:rust` passes. Compile for Windows: `cd apps/pc/src-tauri && cargo xwin check --target x86_64-pc-windows-msvc` has no error and no new warning.
- [ ] Commit `feat(pc): the dog's window in release builds, on macOS and Windows`.

The TypeScript side still calls the old commands until Task 7; the wave is not run as an app in between.

### Task 4: notices and the bundle check

**Files**
- Create: `packages/pet/src/notices.ts`, `packages/pet/src/notices.test.ts`, `scripts/check-pet-bundle.mjs`, `scripts/check-pet-bundle.test.mjs`
- Modify: `packages/pet/package.json` (export `./notices`), root `package.json` (script `check:pet-bundle`)

**Interfaces.** Produces:

```ts
// @tarry/pet/notices
export interface Notice { name: string; version: string; licence: string; text: string }
export const NOTICES: readonly Notice[];   // three.js today
```
```js
// scripts/check-pet-bundle.mjs <dir> [<dir>...]
export function checkPetBundle(files /* { path, size, sha256 }[] */, model /* { size, sha256 } */); // string[] of problems
```

- [ ] Failing tests:

```ts
it('carries the licence three.js ships with, word for word', () => {
  const three = NOTICES.find((n) => n.name === 'three.js')!;
  const root = new URL('../node_modules/three/', import.meta.url);
  expect(three.text.trim()).toBe(readFileSync(new URL('LICENSE', root), 'utf8').trim());
  expect(three.version).toBe(JSON.parse(readFileSync(new URL('package.json', root), 'utf8')).version);
});
```
```js
// node --test
const model = { size: 4031364, sha256: 'm' };
test('one model and nothing of the 2D dog', () => {
  assert.deepEqual(checkPetBundle([{ path: 'assets/x.glb', size: 4031364, sha256: 'm' }], model), []);
  assert.equal(checkPetBundle([], model).length, 1);                                             // no dog at all
  assert.equal(checkPetBundle([{ path: 'a.glb', size: 1, sha256: 'z' }, { path: 'b.glb', size: 4031364, sha256: 'm' }], model).length, 1);
  assert.equal(checkPetBundle([{ path: 'a', size: 4031364, sha256: 'm' }, { path: 'puppy.atlas', size: 9, sha256: 'q' }], model).length, 1);
});
```

  Files are told apart by content, because Metro renames assets to a hash. A file counts as a model when it starts with the bytes `glTF`; the command line part reads the first bytes, the pure function takes `isModel` computed from the extension or from those bytes.
- [ ] Run, implement, run: `pnpm --filter @tarry/pet test`, `node --test scripts/check-pet-bundle.test.mjs`. Commit `feat(pet): the three.js notice, and a check of what a release carries`.

### Task 5: phone: one model, and the 2D dog out of the app

**Files**
- Delete: `apps/mobile/src/app/pet-spike.tsx`, `apps/mobile/src/features/pet/{PetSpikeScreen.tsx,PetSpikeScreen.test.tsx,PetGLView.tsx,PetGLView.test.tsx,assets.ts}`
- Modify: `apps/mobile/src/app/_layout.tsx:99-102`, `apps/mobile/src/features/pet/loadDog.ts`, `Pet3DGLView.tsx`, `PetHomeScreen.tsx` (drop `model="v2"`), `apps/mobile/metro.config.js:8-9`, `apps/mobile/src/test/petMocks.tsx` if it names a removed export

**Interfaces.** Produces `loadDog(): Promise<LoadedDog>` and `Pet3DGLView` without `model`, `msaaSamples` and `onStats`; `applyDogLook` always.

- [ ] Add to `glb.test.ts` a test that would fail today: reading the sources under `src/features/pet` and `src/app`, none contains `dog.glb`, `puppy.atlas`, `from '@tarry/pet'` (without a path), or `pet-spike`.
- [ ] Run `pnpm --filter @tarry/mobile test -- features/pet`: fails. Delete and simplify. Run again, and `pnpm --filter @tarry/mobile typecheck`.
- [ ] Commit `refactor(mobile): one dog model, and no 2D dog in the app`.

---

## Wave 2

### Task 6: pet api, keeper and realtime in `packages/client`

**Files**
- Create: `packages/client/src/pet.ts`, `packages/client/src/petKeeper.ts`, `packages/client/test/unit/pet.test.ts`, `packages/client/test/unit/pet-keeper.test.ts`
- Modify: `packages/client/src/{client.ts,index.ts,errors.ts,messages.ts,realtime.ts}`, `packages/client/src/react/keys.ts`

**Interfaces.** Consumes Task 1, Task 2. Produces:

```ts
// pet.ts
export interface PetApi {
  get(presetId: string): Promise<PetRecord | null>;
  care(presetId: string, action: PetAction, localDay: string): Promise<PetRecord>;
  share(record: PetRecord): Promise<PetRecord>;        // pet_import
}
export function createPetApi(ctx: ClientContext): PetApi;
// petKeeper.ts
export interface PetVault { read(key: string): Promise<string | null>; write(key: string, value: string): Promise<void>; remove(key: string): Promise<void> }
/** `online` is true when a care can be counted now. Always true while the record is only on the device. */
export interface PetSnapshot { record: PetRecord; online: boolean }
export interface PetKeeper {
  load(userId: string): Promise<PetSnapshot>;
  care(userId: string, action: PetAction): Promise<PetSnapshot>;   // rejects with TarryError 'pet_offline'
  forget(userId: string): Promise<void>;
}
export function createPetKeeper(deps: { vault: PetVault; server: PetApi | null; presetId?: string; now?: () => Date }): PetKeeper;
export const petVaultKey: (userId: string) => string;   // `tarry.pet.record.${userId}`
// realtime.ts
export function watchedTables(flags: ReleaseFlags): readonly string[];   // WATCHED_TABLES, plus 'pets' with petSync
// client.ts: CreateTarryClientOptions gains `flags?: ReleaseFlags` (default SHIPPED_FLAGS); TarryClient gains `readonly pet: PetApi` and `readonly flags: ReleaseFlags`
// keys.ts: qk.pet = ['tarry','pet']; invalidationKeysFor('pets') = [qk.pet]
// errors.ts: codes 'pet_offline', 'invalid_day' ('invalid_day' also in SERVER_CODES)
```

Vault value: `{"v":1,"record":PetRecord,"shared":boolean}`. Calls for one user run one after another.

- [ ] Failing tests. `pet.test.ts` follows `notepad.test.ts`: `care` calls rpc `pet_care` with `{ p_preset_id, p_action, p_local_day }` and maps snake_case to `PetRecord`. And:

```ts
it('does not listen to a table production may not have', () => {
  expect(watchedTables(SHIPPED_FLAGS)).toEqual(WATCHED_TABLES);
  expect(watchedTables({ petSync: true, gems: false, paidGems: false })).toEqual([...WATCHED_TABLES, 'pets']);
});
// pet-keeper.test.ts, with a Map for the vault and vi.fn() for the server
it('without a server it keeps the record on the device, per user', async () => {
  const k = createPetKeeper({ vault, server: null, now });
  await k.care('a', 'feed');
  expect((await k.load('a')).record.fullness).toBe(100);
  expect((await k.load('b')).record.fullness).toBe(60);
});
it('two quick taps are one meal', async () => {
  const k = createPetKeeper({ vault, server: null, now });
  await Promise.all([k.care('a', 'treat'), k.care('a', 'treat')]);
  expect((await k.load('a')).record.treats).toBe(1);
});
it('a damaged record starts over and does not throw', async () => {
  vault.write(petVaultKey('a'), '{oops');
  expect((await createPetKeeper({ vault, server: null, now }).load('a')).record.careDays).toBe(0);
});
it('shares what was on the device once, before it reads the server', async () => {
  vault.write(petVaultKey('a'), JSON.stringify({ v: 1, record: { ...newPet('dog-03', day), careDays: 5, lastCareDay: '2027-01-09' }, shared: false }));
  server.share.mockResolvedValue({ ...record, careDays: 5 });
  const k = createPetKeeper({ vault, server, now });
  expect((await k.load('a')).record.careDays).toBe(5);
  await k.load('a');
  expect(server.share).toHaveBeenCalledTimes(1);
});
it('a failed share is tried again next time and the days are kept', async () => { /* share rejects, load gives careDays 5 and online false, next load calls share again */ });
it('offline it shows the last record and counts nothing', async () => {
  server.get.mockRejectedValue(new Error('network'));
  expect(await k.load('a')).toMatchObject({ online: false });
  await expect(k.care('a', 'feed')).rejects.toMatchObject({ code: 'pet_offline' });
});
```

- [ ] Run `pnpm --filter @tarry/client test`, implement, pass `watchedTables(flags)` to `createRealtimeHub` (`client.ts:217`), run again.
- [ ] Commit `feat(client): the puppy's record, on the device or on the server`.

### Task 7: the dog's window on the PC

**Files**
- Move: `apps/pc/pet-spike.html` to `apps/pc/pet.html`; `apps/pc/src/pet/PetSpike3D.tsx` to `PetDog.tsx`; its test to `PetDog.test.tsx`
- Create: `apps/pc/src/pet/PetWindow.tsx`, `apps/pc/src/pet/petMessages.ts`, `petMessages.test.ts`, `apps/pc/src/pet/watchArea.ts`, `watchArea.test.ts`
- Delete: `apps/pc/src/pet/{PetSpikeWindow.tsx,PetCanvas.tsx,stride.ts,stride.test.ts,growth.ts}`
- Modify: `apps/pc/vite.config.ts:13`, `apps/pc/src/pet/{PetMenu.tsx,stage.ts,stage.test.ts,perch.ts,perch.test.ts,otherWindows.ts,petNotify.ts,playHost.ts,playHost.test.ts,dogModels.ts,Pet3DCanvas.tsx,workArea.ts}`, `apps/pc/src/i18n/{ko,en}.ts` (block `pet`)

**Interfaces.** Consumes Task 1 types, Task 3 commands. Produces:

```ts
// petMessages.ts: the only things the two windows tell each other
export interface PetLook { scale: number; feed: 'feed' | 'treat' | null; /** item ids, empty until G1 */ wearing: readonly string[] }
export type PetDid = 'ready' | 'feed' | 'treat' | 'play' | 'open' | 'home';
export const PET_LOOK_EVENT = 'pet-look'; export const PET_DID_EVENT = 'pet-did';
export const FIRST_LOOK: PetLook;                       // { scale: 0.6, feed: null, wearing: [] }
export function readLook(value: unknown): PetLook;      // anything wrong falls back field by field
// dogModels.ts
export const DOG_URL: string; export function dressDogLook(scene: Object3D): void;
// watchArea.ts
export function watchArea(ask: () => Promise<PetArea>, onArea: (area: PetArea) => void, everyMs?: number): () => void; // 30 000 ms and on a screen change; only when it differs
// perch.ts: Rect gains `own?: boolean`
```

Behaviour: `PetWindow` listens for looks, then sends `ready` to window `main`; until a look arrives it uses `FIRST_LOOK`. `dog.root.scale` is `look.scale`; the `cycle` query and both `model` parameters are gone. `MENU` becomes `{ width: 168, height: 156, gap: 6, up: 36 }` with four items. A finished treat toss reports what was given, a fetched boomerang reports `play`. Where `area.perches` is false `watchWindows` is not started. The window hides its canvas and lets clicks through while `pet_hidden_by_app` is true (asked every 2 s where `perches` is false). When nothing moves (`resting`, no pointer within 300 px) it draws at 30 frames a second.

- [ ] Failing tests:

```ts
// petMessages
expect(readLook({ scale: 9, feed: 'cake', wearing: [1, 'crown-gold'] })).toEqual({ scale: 1, feed: null, wearing: ['crown-gold'] });
expect(readLook(null)).toEqual(FIRST_LOOK);
// perch: Tarry's own window is never stood on, and nothing is stood on in front of it
const own = { id: 1, x: 0, y: 100, width: 1000, height: 700, own: true };
const behind = { id: 2, x: 0, y: 400, width: 1000, height: 300 };
const beside = { id: 3, x: 1100, y: 400, width: 500, height: 300 };
expect(findPerches([own, behind, beside], screen, 170).map((p) => p.windowId)).toEqual([3]);
expect(findPerches([behind, own], screen, 170)).toEqual([]);   // in front, but the dog would stand before Tarry
// PetDog, with the harness of PetSpike3D.test.tsx
it('with nothing left to give, feed is disabled');            // look.feed null -> menuitem aria-disabled
it('reports the meal once, after the toss has started');       // emitTo('main','pet-did','feed') exactly once
it('send home and open home report home and open');
it('a smaller dog is drawn smaller and stands on the same floor');  // scale 0.6: placed y equals the grown one's
it('does not ask for windows where it cannot stand on them');  // perches false -> invoke never called with pet_window_rects
it('moves to the new floor when the work area changes');
// watchArea: same area twice -> one call; changed -> two; stop() -> none
```

- [ ] Run `pnpm --filter ./apps/pc test -- src/pet`: fails. Implement. `vite.config.ts` input is always `['index.html', 'pet.html']`.
- [ ] i18n `pet`: `feed`, `play`, `menu` stay; add `open` ("강아지 집 열기" / "Open the puppy's home") and `home` ("집에 들여보내기" / "Send home").
- [ ] Tests pass; `pnpm --filter ./apps/pc build` then `grep -rl "puppy.atlas\|dog.glb" apps/pc/dist` finds nothing.
- [ ] Commit `feat(pc): the dog's window takes its look from Tarry and says what was done`.

### Task 8: phone: the switch is remembered, and the dog has a floor of its own

**Files**
- Create: `apps/mobile/src/features/pet/petPrefs.ts`, `petPrefs.test.ts`, `apps/mobile/src/features/pet/petFloor.ts`, `petFloor.test.tsx`
- Modify: `apps/mobile/src/app/(tabs)/_layout.tsx`, `apps/mobile/src/app/_layout.tsx` (bootstrap), `apps/mobile/src/app/pet.tsx`, `apps/mobile/src/features/pet/PetWalkStrip.tsx` and its two tests, `apps/mobile/src/features/pet/PetHomeScreen.tsx` and its test (the switch only: `usePetPrefs().shown`, `setPetShown`), `apps/mobile/src/features/pet/Pet3DGLView.tsx`, `apps/mobile/src/state/app.ts`, `apps/mobile/src/state/app.pet.test.tsx`, `apps/mobile/src/tabs.test.tsx`, `apps/mobile/src/test/utils.tsx`
- Modify (remove `useDogClearance`): `app/(tabs)/todo.tsx:25,175`, `app/(tabs)/bookmark.tsx:24,110`, `app/(tabs)/calendar.tsx:29,122`, `features/calendar/WeekTimeGrid.tsx:38,186`, `features/storage/StorageView.tsx:79,558`, `features/notepad/NotepadView.tsx:41,93`

**Interfaces.** Consumes nothing new. Produces:

```ts
// petPrefs.ts, the pattern of features/listPrefs.ts
export const PET_PREFS_KEY = 'tarry.pet.prefs';
export interface PetPrefs { shown: boolean }
export const DEFAULT_PET_PREFS: PetPrefs;                 // { shown: false }
export function parsePetPrefs(raw: string | null): PetPrefs;
export function bootstrapPetPrefs(): Promise<PetPrefs>;
export function setPetShown(shown: boolean): Promise<void>;
export function usePetPrefs(): PetPrefs;
export function resetPetPrefs(prefs?: PetPrefs): void;     // tests
// petFloor.ts
export const DOG_FLOOR = 72;
export const DOG_TABS: ReadonlySet<string>;                // todo, bookmark, calendar, archive
export function usePetFloor(tab: string): number;          // DOG_FLOOR or 0; depends on the switch, the tab, the keyboard and `petFailed`
// state/app.ts: gains petFailed: boolean and setPetFailed(failed); loses petWalks, setPetWalks, DOG_CLEARANCE, useDogClearance
// PetScene: ({ tab, children }: { tab: string; children: ReactNode })
```

The floor depends on the tab's own route name (the `screenLayout` argument has `route`), never on focus, so a tab does not change size when it is left.

- [ ] Failing tests:

```tsx
// petPrefs: default off; '{"shown":true}' on; 'x' off; bootstrap after setPetShown(true) gives true (restart)
// state: resetAppState() leaves usePetPrefs().shown as it was
// petFloor, with the real PetScene
test.each(['todo', 'bookmark', 'calendar', 'archive'])('nothing in the %s tab reaches under the dog', async (tab) => {
  resetPetPrefs({ shown: true });
  await renderScreen(<PetScene tab={tab}><View testID="content" /></PetScene>);
  expect(StyleSheet.flatten(screen.getByTestId('pet-scene').props.style)).toMatchObject({ flex: 1, paddingBottom: 72 });
});
test.each(['index', 'settings'])('the %s tab keeps its height', ...);          // paddingBottom 0
it('gives the room back while the keyboard is up');                            // listeners.keyboardWillShow -> 0, hide -> 72
it('gives the room back when the dog could not be drawn');                     // setPetFailed(true) -> 0
it('off: no dog, no floor, and the tab bar is the plain one');
// tabs.test.tsx, real router: with the switch on, `pet-walk` is there on todo and not on settings
```

- [ ] Add one test that reads the sources and expects `useDogClearance` and `DOG_CLEARANCE` nowhere.
- [ ] Run `pnpm --filter @tarry/mobile test`, implement, run again. `_layout.tsx` and `(tabs)/_layout.tsx` and `pet.tsx` lose their `__DEV__` branches for the pet; the strip and the home are loaded with `require` on first use, so a phone with the switch off never loads three.js. `Pet3DGLView` calls `setPetFailed(true)` where it sets `error` today. `renderScreen` resets the pet prefs.
- [ ] Simulator, mock mode, switch on: notepad tab with AI on (`EXPO_PUBLIC_MOCK_SIGNED_IN=1`, `EXPO_PUBLIC_DEV_ROUTE=/archive`): the chat button and the open panel's input are fully above the dog. Take a screenshot for the review.
- [ ] Commit `feat(mobile): the dog has its own floor, and its switch is remembered`.

---

## Wave 3

### Task 9: PC data, the switch and Settings

**Files**
- Create: `apps/pc/src/pet/petSwitch.ts`, `petSwitch.test.ts`, `apps/pc/src/pet/PetDesktop.tsx`, `PetDesktop.test.tsx`, `apps/pc/src/data/petVault.ts`, `apps/pc/src/screens/settings/PetSection.tsx`, `PetSection.test.tsx`
- Modify: `apps/pc/src/native/bridge.ts`, `bridge.test.ts`, `apps/pc/src/data/{ports.ts,hooks.ts}`, `apps/pc/src/data/mock/client.ts`, `apps/pc/src/data/live/{liveClient.ts,liveClient.test.ts}`, `apps/pc/src/app/App.tsx`, `apps/pc/src/screens/settings/SettingsScreen.tsx`, `apps/pc/src/screens/settings/` account section (forget on delete), `apps/pc/src/i18n/{ko,en}.ts`

**Interfaces.** Consumes `createPetKeeper`, `PetVault`, `petVaultKey`, `watchedTables` (6); `PetLook`, `PetDid` (7); commands (3). Produces:

```ts
// ports.ts
export interface PetState { record: PetRecord | null; online: boolean }
export interface PetPort extends Store<PetState> { care(action: PetAction): Promise<void>; forget(): Promise<void> }
// TarryClient gains: pet: PetPort; flags: ReleaseFlags
// hooks.ts
export function usePet(): { view: PetView | null; online: boolean; care(action: PetAction): Promise<void> }; // the view is worked out again every minute
export function useFlags(): ReleaseFlags;
// bridge.ts, NativeApi gains
petOpen(): Promise<void>; petClose(): Promise<void>; petArea(): Promise<PetArea | null>;
petLook(look: PetLook): Promise<void>; onPetDid(listener: (did: PetDid) => void): Promise<NativeUnsubscribe>; showMain(): Promise<void>;
// petSwitch.ts
export const PET_SWITCH_KEY = 'tarry.pet.desktop';
export const petSwitch: Store<boolean> & { set(on: boolean): void };
// MockOptions gains: flags?: ReleaseFlags (default ALL_FLAGS); pet?: Partial<PetRecord>
```

`PetDesktop` renders nothing and is mounted once inside `RequireAuth`. It opens the window while the switch is on and the user is signed in, sends the look on `ready` and when it changes, and turns reports into `care`, `navigate('/pet')` with `showMain()`, or the switch off. In the browser all native calls are no-ops and `petArea` is null.

- [ ] Failing tests:

```tsx
it('is off at first and comes back after a restart', async () => {
  renderApp({ route: '/settings', native });
  expect(native.petOpen).not.toHaveBeenCalled();
  await user.click(screen.getByRole('switch', { name: '바탕화면에 강아지 보이기' }));
  expect(native.petOpen).toHaveBeenCalledTimes(1);
  // unmount, then renderApp({ keepStorage: true }) -> petOpen called without a click
});
it('closes at sign-out and keeps the switch');
it('a window that cannot be opened turns the switch off and says so');         // petOpen rejects -> '강아지를 부르지 못했어요'
it('a meal reported by the dog is counted once and the dog hears the new look'); // did('feed') -> petLook last call feed: 'treat'
it('send home turns off the switch that Settings shows');                      // two users of the switch see one value
it('with petSync off the live client never calls the server for the pet');     // liveClient.test: no rpc pet_care, no from('pets')
it('deleting the account removes the record of this PC');
```

- [ ] Run `pnpm --filter ./apps/pc test`, implement, run again. The live client builds the keeper with `server: flags.petSync ? sdk.pet : null` and `createTarryClient({ flags: SHIPPED_FLAGS, ... })`. With `petSync`, `invalidate(qk.pet)` reloads.
- [ ] Strings (ko / en): `settings.pet.title` 강아지 / Puppy; `settings.pet.show` 바탕화면에 강아지 보이기 / Show the puppy on the desktop; `settings.pet.hint` 태리를 다시 켜도 그대로예요 / Stays this way after a restart; `settings.pet.openHome` 강아지 집 열기 / Open the puppy's home; `settings.pet.failed` 강아지를 부르지 못했어요 / The puppy could not come out; `pet.offline` 연결되면 돌볼 수 있어요 / You can care for it once connected.
- [ ] Commit `feat(pc): a switch for the dog on the desktop, and its saved days`.

`openHome` goes to `/pet`, which Task 11 adds; until then it falls back to `/`.

### Task 10: phone data, home and the Settings row

**Files**
- Create: `apps/mobile/src/data/petVault.ts`, `apps/mobile/src/data/petPort.ts`, `petPort.test.ts`
- Delete: `apps/mobile/src/features/pet/{homeRules.ts,homeRules.test.ts,usePetDay.ts}`
- Modify: `apps/mobile/src/data/{ports.ts,clientPorts.ts,mock.ts,hooks.ts}`, `apps/mobile/src/state/{app.ts,app.pet.test.tsx}`, `apps/mobile/src/features/pet/{usePetPlay.ts,PetWalkStrip.tsx,PetHomeScreen.tsx,Pet3DGLView.tsx}` and their tests, `apps/mobile/src/app/(tabs)/settings.tsx:113-119`, every caller of `usePetOwner`, `apps/mobile/src/i18n/{ko,en}.ts`

**Interfaces.** Consumes Task 6, Task 8. Produces:

```ts
export interface PetState { record: PetRecord | null; online: boolean }
export interface PetPort { state: Store<PetState>; care(action: PetAction): Promise<Result<void>>; forget(): Promise<void> }
// TarryPorts gains: pet: PetPort; flags: ReleaseFlags
export function createPetPort(deps: { keeper: PetKeeper; userId: Store<string | null> }): PetPort;
export function usePet(): { view: PetView | null; online: boolean; care(action: PetAction): Promise<Result<void>> };
export function useFlags(): ReleaseFlags;
// Pet3DGLView gains: scale?: number (dog.root.scale)
// state/app.ts loses petHome, petOwner, updatePetHome, refreshPetDay, ownPetHome, usePetOwner
```

- [ ] Failing tests:

```tsx
it('the row is there for everyone and opens the home');           // settings: open-pet with __DEV__ false
it('shows saved days after a restart');                           // same vault, new ports -> '돌본 날 1일'
it('feeding twice quickly counts one meal');
it('a boomerang brought back counts as play once a day');
it('offline: the three buttons are off and the reason is shown'); // state.online false -> pet-feed disabled, '연결되면 돌볼 수 있어요'
it('the switch says 화면에 강아지 보이기 and moves the floor');    // pet-walk-switch -> usePetPrefs().shown
it('another account has its own puppy, and signing back in brings the first one back');
it('a dog that cannot be drawn leaves the bars and the switch usable'); // '강아지를 불러오지 못했어요'
it('with petSync off nothing is asked of the server');
```

- [ ] Run, implement, run. Replace `pet.walkTabs` with "화면에 강아지 보이기" / "Show the puppy on screen"; remove `pet.preview`; add `pet.offline`, `pet.failed`. Deleting the account calls `pet.forget()`.
- [ ] Simulator in mock mode: home at 393 pt and 320 pt width, both languages. Commit `feat(mobile): the puppy's home for everyone, with its days saved`.

---

## Wave 4

### Task 11: the puppy's home on the PC, the floor in Tarry's window, licences

**Files**
- Create: `apps/pc/src/screens/pet/{PetHomeScreen.tsx,PetHomeScreen.test.tsx,RoomCanvas.tsx,roomPlay.ts,roomPlay.test.ts,pet.css}`, `apps/pc/src/pet/{petFloor.ts,petFloor.test.ts}`, `apps/pc/src/screens/settings/NoticesSection.tsx`
- Modify: `apps/pc/src/app/{App.tsx,AppShell.tsx,app-routes.test.tsx}`, `apps/pc/src/styles/app.css:556` (`.shell`), `apps/pc/src/styles/base.css`, `apps/pc/src/components/Icon.tsx` (icon `paw`), `apps/pc/src/screens/settings/SettingsScreen.tsx`, `apps/pc/src/i18n/{ko,en}.ts`

**Interfaces.** Consumes `usePet`, `petSwitch`, `petArea` (9), `Pet3DCanvas`, `DogRig` (7), `NOTICES` (4). Produces:

```ts
// petFloor.ts
export interface Box { x: number; y: number; width: number; height: number }
export const DOG_HEIGHT = 160;
/** How much of the window's lower edge lies where the dog walks. 0 when they share no column of the screen. */
export function floorOverlap(window: Box, area: Box, dogHeight: number): number;
export function usePetFloor(): number;   // 0 while the switch is off, in full screen, and in the browser
// roomPlay.ts
export interface RoomPlay { toss(): boolean; throwBoomerang(): boolean; update(dt: number): boolean; cancel(): void }
export function createRoomPlay(rig: DogRig, onEvent: (event: 'fed' | 'fetched') => void): RoomPlay;
// PetHomeScreen has a header slot and a tab row ready for G1: props none, `data-testid="pet-home-extra"` is where G1 mounts
```

- [ ] Failing tests:

```ts
const area = { x: 0, y: 25, width: 1440, height: 800 };                                     // floor at 825
expect(floorOverlap({ x: 0, y: 25, width: 1440, height: 800 }, area, 160)).toBe(160);      // maximised
expect(floorOverlap({ x: 100, y: 100, width: 900, height: 600 }, area, 160)).toBe(35);     // 700 against 665
expect(floorOverlap({ x: 100, y: 100, width: 900, height: 500 }, area, 160)).toBe(0);
expect(floorOverlap({ x: 1500, y: 25, width: 1440, height: 800 }, area, 160)).toBe(0);     // another monitor
expect(floorOverlap({ x: 0, y: 25, width: 1440, height: 900 }, area, 160)).toBe(160);      // never more than the dog
```
```tsx
it('내 강아지 is in the side menu with AI on and off and opens /pet');
it('feeds, treats and plays, and shows the day’s checks');            // mock: 밥 주기 -> 했어요
it('the home and Settings move the same switch');
it('the shell leaves the floor free');                                // petArea and window box stubbed -> documentElement style '--pet-floor: 160px'
it('shows the three.js licence and that the dog is not MIT');
```

- [ ] `/pet` is `lazy(() => import(...))` inside `Suspense`; `useOpenScreen` knows `pet`. `.shell` (`app.css:556`, already `border-box` with a top padding) gets `padding-bottom: var(--pet-floor, 0px)`; the variable is set on `document.documentElement`, because dialogs, toasts and the floating chat are `position: fixed` and do not sit inside `.shell`: each fixed element that reaches the lower edge adds it to its own `bottom` or `padding-bottom`, and `.modal`'s `max-height` (`base.css:172`) subtracts it. A test reads the style files and fails for a `position: fixed` rule that neither uses the variable nor is on a short list of full-screen backdrops with a reason. Moving and resizing of the window update the floor at most every 100 ms.
- [ ] After `pnpm --filter ./apps/pc build`, the entry chunk of `index.html` does not contain `WebGLRenderer`.
- [ ] Commit `feat(pc): the puppy's home, and a floor of its own under Tarry`.

### Task 12: the licence notice on the phone

**Files**
- Create: `apps/mobile/src/app/notices.tsx`, `apps/mobile/src/notices.test.tsx`
- Modify: `apps/mobile/src/app/_layout.tsx` (Stack screen `notices`), `apps/mobile/src/app/(tabs)/settings.tsx` (row under the privacy row, testID `open-notices`), `apps/mobile/src/i18n/{ko,en}.ts`

- [ ] Failing test: the row opens `/notices`; the screen shows "three.js", the word "MIT License" from `NOTICES`, and "강아지 그림과 3D 모델은 MIT 라이선스가 아니에요".
- [ ] Implement, run, commit `feat(mobile): the open source notice`.

---

## Wave 5

### Task 13: gate and the checks only a person or a device can do

**Files:** none, unless a check finds a fault (then a fix task of its own, with a test).

- [ ] The whole gate from "Global constraints".
- [ ] `pnpm --filter @tarry/mobile build` and, in `apps/mobile`, `pnpm exec expo export --platform android --output-dir dist-android`, `pnpm --filter ./apps/pc build`; `pnpm check:pet-bundle` on the three output folders: no problem.
- [ ] macOS release build, installed: switch on, restart, sign out and in; drag onto another app's window; Tarry in front of that window (the dog leaves); close Tarry's window and click the Dock icon; quit. CPU of all Tarry processes with the dog resting and walking over 5 minutes: write both numbers into the PR. Target: resting no more than 5% of one core above the switch-off value. If missed, lower the resting frame rate before the release.
- [ ] `sh apps/pc/scripts/release-windows.sh` without `--publish` makes an installer. Hand it to the owner with the list below.
- [ ] iPhone (after `expo prebuild --clean`) and one Android phone: switch on, four tabs, notepad button, keyboard, play, 10 minutes of use.

**On a real Windows PC (nobody has run this yet):**

| # | Do | Expect |
|---|----|--------|
| 1 | Turn the switch on | The dog appears with no frame, no black or white box, no taskbar button |
| 2 | Click beside the dog, on the desktop behind it | The click reaches the desktop |
| 3 | Open and close its menu ten times | It does not jump or flash |
| 4 | Scaling 100%, 125%, 150% | Paws stand on the taskbar's upper edge |
| 5 | Taskbar hidden automatically, and moved to another side | It stands on the new floor within 30 s |
| 6 | A full-screen video, a game, a slide show | It is gone, and comes back after |
| 7 | Type in another app while it walks | The keyboard stays in that app |
| 8 | Alt+F4, sleep and wake, unplug a monitor | Tarry and the dog still work |
| 9 | Task Manager, 5 minutes | Note CPU and memory |
| 10 | Turn the switch off, restart Tarry | It stays away |

## Release gate (not a task)

- This plan may ship on 2027-01-09 with all flags off if Task 13 is done by 2027-01-08. Nothing new reaches the server.
- To turn `petSync` on: (1) the owner posts the policy change naming the puppy's record (spec, "방침과 약관에 더할 것"); (2) 7 days pass, or 30 if the owner decides policy section 16 asks for it; (3) `supabase db push` of `20270103000001`; (4) a one-line PR sets `petSync: true`; (5) new app builds go to the stores **after** that day, since approval releases them at once. Posted on 2027-01-03, the earliest day is 2027-01-10. It is meant to happen together with G1.
- Terms of use: no change for this stage.
