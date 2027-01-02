# 기기가 파일을 쥐는 보관 (설계)

2027-01-02. 상태: 소유자 결정 반영, 구현 전.

## 왜

`fd809b1`(AI 선택 기능)은 보관소 파일을 서버에 지울 때까지 두고 계정마다 1GB를 주도록 바꿨다. 소유자는 서버 저장 비용을 지고 싶지 않다. 그래서 파일은 예전처럼 기기가 쥐고, 서버(릴레이)는 48시간 동안만 옮겨 주는 통로로 돌아간다.

`fd809b1`은 `main`에만 있고 배포된 적이 없다. 운영 DB, 서버 함수, 릴레이, 출시된 앱은 모두 `d1c0e73` 이전 상태다. 그래서 되돌릴 것은 코드와 문서뿐이다.

## 소유자가 정한 것

1. 저장소는 원래 하던 방식대로 쓴다. 서버는 48시간만 보관한다.
2. 폰의 보관 탭은 메모장만 연다. 글과 사진만 다루고, 폰 앱이 쥐고 있다가 다른 기기가 로그인하면 이어 준다.
3. PC의 저장소는 폴더를 트리로 보여 주고, 왼쪽에 "나와의 채팅"을 되살린다. (superseded by Amendment C: the chat is no longer on the left; it opens in the content pane.)

## 그대로 두는 것

`fd809b1`의 나머지는 건드리지 않는다: 기기 자동 등록, AI 켜기와 끄기, 이 기기만 로그아웃, 푸시 토큰 한 기기 규칙, 북마크 미리보기, 목록 1000행 넘겨 읽기.

## 1. 릴레이

- 모든 업로드는 48시간 뒤 지운다. `d1c0e73`의 파일 동작으로 돌아간다.
- 없앤다: 계정 용량(`QUOTA_BYTES`, 507 응답), `GET /usage`, `/files/exists`, 같은 id로 다시 올리기, `BACKFILL_BEFORE`, 보관 파일 만료 없음(9999년), 참조 없는 파일 정리.
- `supabase/migrations/20270101000002_storage_retention.sql`과 그 pgTAP 테스트는 지운다. 운영에 적용된 적이 없다.
- 기기 자동 등록이 릴레이 토큰에 요구하는 것(기기 행)은 그대로다.

## 2. 다시 보내 달라고 하기

예전 장치를 되살리고 폰까지 넓힌다.

- **요청**: `storage_files.restore_requested_at`을 채운다 (`requestRestore`). 컬럼과 마이그레이션 `20261212000002_storage_restore.sql`은 이미 운영에 있다.
- **응답**: 그 파일의 사본을 가진 기기가 새 전송 id로 다시 올리고 `completeRestore`로 행을 고친다.
  - PC: 예전처럼. 켜질 때, 다시 연결될 때, `storage_files`가 바뀔 때.
  - **폰: 새로 만든다.** 앱이 켜질 때, 앞으로 돌아올 때, `storage_files`가 바뀔 때. 앱이 꺼져 있으면 응답하지 않는다.
  - 두 기기가 같은 요청에 동시에 응답해도 행이 깨지지 않는다. 먼저 끝난 쪽이 요청을 닫고, 늦은 쪽의 업로드는 48시간 뒤 사라진다.
  - 한 기기는 같은 요청에 한 번만 응답한다. 실패하면 다음 기회(다시 켜짐, 다시 연결)에 다시 해 본다.
- **받기**: 전송이 다시 48시간짜리이므로 `d1c0e73`처럼 자동으로 받는다 (폰은 사진과 문서, PC는 전부). 받은 파일은 기기에 저장한다.

## 3. 언제 요청하나

- **열 때**: 메모 속 사진이나 저장소 파일을 여는데 기기에 사본이 없고 살아 있는 전송도 없으면 요청하고 20초 기다린다 (`d1c0e73`의 `restoreWait`, `noteImages` 동작).
- **로그인했을 때, 그리고 앱을 켤 때마다 (새로 만든다)**: 메모가 가리키는 사진 가운데 이 기기에 사본이 없고 살아 있는 전송도 없는 것을 한꺼번에 요청한다. 이미 요청 중인 것은 건너뛴다. 한 번에 200개까지, 나머지는 다음에 켤 때.
  - 이것이 "다른 기기에 로그인하면 이어 준다"의 구현이다. 새 기기가 달라고 하고, 쥐고 있는 기기가 켜져 있을 때 준다.
  - 폰과 PC 둘 다 한다. 저장소의 일반 파일은 한꺼번에 요청하지 않는다 (열 때만).

## 4. 기기에 두는 사본

- 폰: `Documents/Tarry/` (지금과 같다). 로그아웃해도 지우지 않는다 (지금과 같다).
- PC: `~/.tarry/attachments/<전송 id>/`. **런타임의 30일 정리가 보관소 파일과 메모 사진의 사본을 지우지 않게 한다.** 지금은 지워서, AI를 켠 PC는 30일 뒤 다시 보내 주지 못한다.
- 다른 기기에서 받아 온 메모 사진도 기기에 저장해서, 그 기기도 쥐고 있는 기기가 된다 (PC의 `fetchAttachment`는 지금 저장하지 않는다).

## 5. 폰 화면

- 보관 탭은 메모장만 보여 준다. 메모장/저장소 전환 버튼을 없앤다. 탭 이름은 "메모장" / "Notepad".
- 저장소 화면 코드는 지우지 않고 가려 둔다 (`archive.tsx`의 상수 하나). 나중에 다시 열 수 있다.
- 메모 사진은 지금처럼 "메모장 사진" 폴더의 `storage_files` 행과 기기 사본으로 둔다.
- 사진이 아직 없을 때: 자리 표시와 이름, 그리고 "다른 기기에서 가져오는 중이에요" / "Getting this from another device". 20초가 지나도 없으면 "이 사진이 있는 기기에서 태리를 열면 가져와요" / "Open Tarry on the device that has this picture".
- 설정의 "사용 중 … / 1GB" 줄을 없앤다.
- 폰에는 "나와의 채팅"이 없다.

## 6. PC 화면

- 옆 메뉴: "저장소" 하나만 둔다 (지금 "보관소"라고 적힌 항목의 이름을 바꾼다, 영어 "Storage"). "메모장" 항목은 뺀다.
- **저장소 화면 위에 탭이 두 개 있다** (소유자 결정, 2027-01-02): 왼쪽 "개인 메모" / "Personal notes", 오른쪽 "메모장" / "Notepad". 저장소를 누르면 "개인 메모" 탭이 먼저 열린다. "메모장" 탭은 지금의 메모장 화면이다. 주소는 `/storage`와 `/storage?tab=notepad`이고, 예전 `/notepad`는 메모장 탭으로 보낸다.
- **"개인 메모" 탭은 세 칸이다.** 열면 "개인 메모" 폴더가 골라져 있다. 폴더가 없으면 이때 만든다. (superseded by Amendment C: two columns.)
  1. **나와의 채팅 (왼쪽, 320px)**: 나에게 남기는 메모. `conversations.kind = 'notes'` 대화를 그대로 쓴다 (`getOrCreateNotesConversation`, `sendNote`가 남아 있다). `MessageList`와 `Composer`를 다시 쓴다. AI 답은 없다. 입력 칸 안내는 "나에게 메모 남기기", 빈 화면은 "나에게 남기는 메모". 파일을 붙이거나 끌어다 놓을 수 있다. 메시지를 지울 수 있다. AI가 꺼져 있어도 된다. 칸 머리의 버튼으로 접을 수 있고, 창 너비가 1000px보다 좁으면 접힌 채로 시작한다. (superseded by Amendment C: the place, the width and the collapse rule.)
  2. **폴더 트리 (가운데, 220px)**: 맨 위에 "전체", 그 아래 "개인 메모" 폴더, 그 아래 나머지 폴더들. 들여쓰기로 깊이를 보이고 접고 펼 수 있다 (`folderTree()`가 이미 순서와 깊이를 준다, 최대 3단계). 폴더를 누르면 오른쪽에 그 안의 파일이 나온다. (superseded by Amendment C: the tree is the right column.)
  3. **파일 (오른쪽)**: 지금의 타일과 동작(올리기, 새 폴더, 이름 바꾸기, 옮기기, 지우기, 미리보기)을 그대로 둔다. 위쪽 경로 표시는 남긴다. (superseded by Amendment C: files use the content pane on the left.)
- **나와의 채팅에 붙인 파일은 저장소의 "개인 메모" 폴더에 원본으로 들어간다** (소유자 결정, 2027-01-02). 영어 화면에서는 "Personal notes".
  - 폴더가 없으면 맨 위 단계에 만든다. 보통 폴더라서 이름을 바꾸거나 파일을 다른 폴더로 옮길 수 있다.
  - 파일마다 `storage_files` 행이 생기므로 48시간이 지나도 다른 기기가 다시 보내 달라고 할 수 있다. 채팅에서 그 파일을 열 때도 같은 길로 가져온다.
  - 행은 처음 올린 전송 번호를 `origin_transfer_id`에 적어 둔다 (새 칸, 비어 있어도 된다). 다시 보내면서 `transfer_id`가 바뀌어도 채팅의 파일과 행을 이어 준다.
  - 채팅에서 파일이나 메시지를 지우면 "개인 메모"에 있는 그 파일도 지운다. 다른 폴더로 옮겨 둔 파일은 남긴다.
  - 저장소에서 파일을 지우면 채팅의 그 파일도 없앤다.
  - 이 변경 전에 붙인 파일은 사본을 가진 PC가 켜질 때 한 번 "개인 메모"에 넣는다.
- 없앤다: 설정의 사용량 줄, 용량 초과 상태, "서버에서 찾을 수 없음" 상태. 대신 파일이 이 PC에 없고 가져오는 중이면 타일에 "다른 기기에서 가져오는 중"을 보인다.

## 7. 글과 문서

- 개인정보 처리방침 (한국어, 영어): 보관을 "업로드 후 48시간 뒤 자동 삭제"로 되돌린다. 1GB, "지울 때까지 보관", "이전에 올린 파일을 다시 올림"을 뺀다. 남는 변경: AI는 원하면 켜는 기능, 북마크 미리보기, 기기 등록, 암호화 키가 서버에 있다는 설명, "파일 원본은 이용자 기기에 있고, 다른 기기가 요청하면 그 기기가 다시 올린다". 공고 2027-01-02, 시행 2027-01-09는 그대로 두고 변경 목록을 고친다. **오늘 다시 게시한다** (지금 게시된 공고가 하지 않을 일을 알리고 있다).
- 홈페이지 문구 (한국어, 영어), `README.md`, `docs/README-ko.md`, `docs/ARCHITECTURE.md`, `docs/store-listing.md`: 서버 보관과 1GB를 말하는 곳을 고친다.
- 런타임이 파일을 저장소에 넣었다고 답할 때, 폰에서는 저장소가 보이지 않으므로 "PC의 저장소"라고 말한다.

## 알고 가는 한계

- 사진을 쥔 기기가 하나뿐인데 그 기기를 잃으면 사진은 돌아오지 않는다. 글은 서버에 있어서 남는다.
- 쥔 기기에서 태리가 꺼져 있으면 다른 기기는 그 사진을 보지 못한다. 켜지면 온다.
- 폰에서는 저장소 파일과 AI가 만든 서류를 볼 수 없다. PC에서 본다.
- 아직 업데이트하지 않은 PC가 저장소에서 파일을 지우면 채팅의 파일은 남는다. 사본을 가진 새 PC가 다음에 켜질 때 그 파일을 "개인 메모"에 다시 넣을 수 있다. 모든 PC가 업데이트되면 없어진다.
- 폰의 기기 사본은 계정별로 나뉘어 있지 않다 (지금도 그렇다). 이번에는 손대지 않는다.

## 확인할 것

- 릴레이: 48시간 만료가 모든 파일에 적용된다. 없앤 경로가 404다.
- 다시 보내기: 요청, 폰의 응답, PC의 응답, 두 기기 동시 응답, 실패 뒤 재시도.
- 한꺼번에 요청: 사본 있는 것과 살아 있는 전송은 건너뛴다, 200개 상한, 이미 요청 중인 것 건너뛰기.
- PC 30일 정리가 보관소 파일과 메모 사진을 남긴다.
- 폰: 보관 탭에 메모장만, 설정에 사용량 줄 없음, 사진 자리 표시 문구.
- PC: 나와의 채팅 보내기·지우기·파일 붙이기, AI 꺼진 상태, 접기, 트리 접고 펴기와 폴더 고르기, 채팅에 붙인 파일이 "개인 메모" 폴더에 생기는지, 양쪽에서 지우기, 다른 PC가 48시간 뒤에 다시 받는지. ("접기" is superseded by Amendment C: there is nothing to collapse.)
- 옛 앱(출시된 0.1.21, 폰 0.1.2)은 서버가 그대로이므로 영향이 없다.

## Amendment C (2027-01-02): two columns

This replaces the three-column layout and the collapse rule of section 6.

- The "개인 메모" tab has two columns: one wide content pane on the left and the folder tree on the right. Neither column collapses, and the screen does not measure its width.
- Choosing "개인 메모" in the tree shows the chat with myself in the content pane. Choosing any other folder, or "전체", shows that folder's files in the same pane.
- The tab opens on the chat, without waiting for the "개인 메모" folder. The tree always has a "개인 메모" row right after "전체", also before the folder exists. A choice the user has made is not overridden when the folder is found later.
- The chat header has a button, "파일 목록 보기" / "Show files", that shows the files of the "개인 메모" folder, so a file without a chat message stays reachable. That file list has a button, "나와의 채팅 보기" / "Show chat", to go back. The first button is disabled while the folder does not exist.
- Going to the "개인 메모" folder by a folder tile or the breadcrumb shows the chat, as the tree does. Its subfolders behave like any other folder.
- Focus stays on the tree item after choosing a folder there. The two buttons above hand the focus to each other, and a tile or breadcrumb that leads to the chat puts it on "파일 목록 보기".
- A file dropped on the chat is attached to the message. A file dropped on a file list is uploaded to that folder.
- An upload started in a file list keeps its progress and cancel button while the chat is shown, and they are there again on return.
