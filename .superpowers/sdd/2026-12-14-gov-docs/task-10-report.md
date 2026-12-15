# Task 10 report

## Done
- `apps/runtime/test/govFlow.test.ts`: real `JobProcessor` over FakeSupabase, fake driver, scripted engine calling the real tools: gov_doc_guide, request_identity (secure.submit job sealed with the account file key), browser_fill_secret x4, confirm_action (confirm.approve job, timeout_sec 300), save_to_storage (fake uploader, folder 서류). Asserts driver fills are exactly `#oacx_name=김태리`, `#oacx_birth=19900101`, `select[data-id=oacx_phone1]=010`, `#oacx_phone2=12345678`; values absent from DB rows (sealed ciphertext stripped), surface records, job results, tool results returned to the engine, engine prompts/history, and every log line; `vault.value(ref, ...)` null for all four fields after the run.
- Privacy ko/en: new section 3의2 / 3-2, plus purpose item 7, an items-table row, a retention-table row, changelog line. Posted and effective both 2026-12-14 (top line and changelog).
- HANDOVER: new 25차 section (summary, 0단계 results, what remains).

## agent_jobs retention (found)
No cleanup of `agent_jobs` exists. Crons: send-reminders, calendar-sync-*, cleanup-agui-event-blobs, edge-housekeeping (deletes oauth_states, pairing_attempts, core_release_challenges only). `agent_jobs` rows go only via ON DELETE CASCADE (message/conversation/account deletion) or the user's RLS delete policy. So the sealed ciphertext stays in `payload` until that conversation or the account is deleted. The policy says exactly that ("자동으로 지우는 주기는 따로 없습니다"), not a short period.

## Concerns to weigh
1. Policy section 16 promises notice 7 days before effect; same-day 시행일 contradicts it (user approved; flagged in HANDOVER). The existing Gmail changelog line (was 시행 12-21) is merged into the 12-14 line since the document has one effective date.
2. I did not claim operator-proof encryption: the file key is in auth user_metadata. Text says "암호화해 전송", "암호문으로만 지난다".
3. Possible leak to the AI vendor not covered by the test: nothing in the playbook forbids the engine from taking a page snapshot after fills; accessibility snapshots may include typed input values. The policy says values are not passed to the AI engine; that is true of the tools' outputs, but a post-fill snapshot could break it. Suggest a playbook rule "do not snapshot the form after filling" (not done, out of scope).
4. `aside_no_stdin` step and hint exist but the driver never emits that step. Noted in HANDOVER.
5. Pre-existing flake: `test/govTools.test.ts` (uses a 10ms `tick()` after starting request_identity, which awaits a prefs file read first) fails 2-3 tests intermittently in the full parallel runtime run; 31/31 pass alone. Not touched.

## Verification
- govFlow: 1/1 pass.
- Runtime full: 768 pass, 2-3 govTools flakes under parallel load (see 5); typecheck clean; `pnpm --dir apps/runtime build` OK (tarry-runtime.mjs 4.41 MB).
- PC vitest 513 pass; mobile jest 541 pass (9 skipped); a2ui 386; a2ui-react 382; a2ui-native jest 330. Typechecks clean: runtime, pc, mobile (after building a2ui-react, a2ui-native, notepad-editor dist).
- Web build not run (only mdx content changed); no em-dashes in the policy files.
