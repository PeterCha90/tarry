# 스토어 등록 문구 (App Store, Google Play)

카피라이팅 스킬로 쓴 문구다 (`copywriting/tarry/04-copy.md`의 "스토어 1라운드" A안, 2026-12-13 컨펌). 공식 1(문제 / 동요 / 해결), 경고 헤드라인. 두 스토어에 같은 문장을 쓴다. 문구를 바꾸면 04-copy.md에도 기록한다.

2027-01-01: AI를 선택 기능으로 바꾸면서 문구를 새로 썼다. 아직 컨펌 전 초안이다.

지킨 규칙:

- 다른 플랫폼 이름(Android, Google Play)을 App Store 문구에 쓰지 않는다. Play 문구에는 iPhone, App Store를 쓰지 않는다.
- 아직 없는 기능, 순위, 가격 자랑을 쓰지 않는다. "무료"는 이름, 부제, 키워드에 넣지 않는다.
- Claude Code, Codex는 설명에서 "필요한 것"으로만 말하고 이름, 부제, 키워드에는 넣지 않는다. Ollama는 엔진 선택지에서 빠져 있으니 "준비 중"으로만 쓴다.

## 공통

| 항목 | 값 |
|---|---|
| 번들 ID / 패키지 | `app.tarry.mobile` |
| 버전 | 0.1.0 |
| 분류 | 생산성 (Productivity) |
| 지원 URL | https://tarry.here |
| 마케팅 URL | https://tarry.here |
| 개인정보처리방침 URL | 아직 없음 (두 스토어 모두 필수) |
| 가격 | 무료, 앱 내 구입 있음 (후원 3종, 소모성) |

## 한국어

**이름** (30자): 태리 Tarry

**부제** (30자, App Store): 할 일, 일정, 메모, 파일을 한곳에

**짧은 설명** (80자, Google Play): 할 일, 일정, 메모, 파일, 북마크를 한곳에 모아요. AI는 원하면 켜는 기능이에요.

**프로모션 텍스트** (170자):

할 일, 일정, 메모, 파일을 한곳에 두세요. 로그인만 하면 폰과 PC에서 같이 써요. 원하면 PC에서 AI를 켜고 채팅으로 맡길 수도 있어요.

**키워드** (100자, 쉼표로 구분):

AI비서,할일,투두,북마크,일정,캘린더,강아지,비서,에이전트,리마인더,생산성,메모,챗봇

**설명**:

```
할 일, 일정, 메모, 파일을 한곳에.

태리(Tarry)는 할 일, 일정, 메모, 파일, 북마크를 한곳에 두는 강아지 앱이에요. 로그인만 하면 써요. 따로 설정할 것이 없어요.

■ 한곳에서 하는 일
· 할 일을 카테고리로 나누고 마감과 알림을 정해요. 손가락으로 끌어서 순서도 바꿔요.
· 일정은 Calendar 탭에서 보고, Google 캘린더를 연결해 같이 써요.
· 메모장에 글과 사진을 적어요.
· 파일은 보관함에 넣어요. 지울 때까지 남고, 다른 기기에서도 열려요. 계정마다 1GB, 파일 하나는 100MB까지예요.
· 링크를 저장하면 제목과 미리보기 그림이 붙어요.

■ 원하면 켜는 AI
AI는 선택 기능이에요. 켜려면 Claude Code나 Codex가 설치된 PC, 내 API 키, 태리 PC 앱이 필요해요. Ollama 지원은 준비 중이에요. PC 앱 설정에서 켜면 폰에도 채팅이 생겨요. 채팅으로 부탁한 할 일, 일정, 링크가 Todo, Calendar, Bookmark 탭에 들어가는 걸 바로 볼 수 있어요. PC가 꺼져 있으면 부탁은 쌓였다가 PC가 켜지면 처리돼요.

■ 얼굴도 이름도 직접 골라요
시바부터 닥스훈트까지 강아지 열한 마리가 기다려요. 이름은 마음대로 지어 주세요. 태리라는 이름은 비서를 뜻하는 영어 단어 secretary의 마지막 네 글자 tary에서 왔어요.

■ 내 데이터가 있는 곳
할 일, 북마크, 일정, 메모, 채팅은 기기끼리 맞추려고 서울에 있는 서버에 저장돼요. 보관소 파일은 지울 때까지 서버에 있고, 계정을 지우면 함께 지워요. 파일은 암호화해 보관해요. 키가 계정 정보와 함께 서버에 있어서 종단 간 암호화는 아니에요. AI를 켰을 때 태리가 기억하는 내용은 내 PC에만 저장돼요.

■ 가격
태리 앱은 무료예요. AI를 켜면 AI 사용량은 AI 회사에 내요.
```

## English

**Name** (30): Tarry

**Subtitle** (30, App Store): To-dos, notes & files together

**Short description** (80, Google Play): To-dos, calendar, notes, files and bookmarks in one place. AI is optional.

**Promotional text** (170):

Keep to-dos, calendar, notes and files in one place. Just sign in, on phone and PC. Optional: turn on AI from your PC and ask in chat.

**Keywords** (100, comma separated):

AI assistant,to-do,todo,bookmark,calendar,schedule,dog,agent,reminder,productivity,notes,chat

**Description**:

```
To-dos, calendar, notes and files, all in one place.

Tarry is a dog app that keeps your to-dos, calendar, notes, files and bookmarks together. Just sign in. There is nothing to set up.

■ What you do in one place
· Sort to-dos into categories, set due dates and reminders, and drag them into your own order.
· See events in the Calendar tab, and connect your Google Calendar.
· Write text and add pictures in the notepad.
· Put files in the archive. They stay until you delete them and open on your other devices. Up to 1 GB per account, 100 MB per file.
· Save a link and it gets a title and a preview picture.

■ AI, only if you want it
AI is optional. To turn it on you need a PC with Claude Code or Codex installed, your own API key, and the Tarry PC app. Ollama support is coming soon. Turn it on in the PC app settings and chat appears on your phone too. Watch the to-dos, events and links you ask for land in the Todo, Calendar and Bookmark tabs. If your PC is off, requests wait and are handled once it is on.

■ Pick the face and the name
Eleven dogs are waiting, from a Shiba to a Dachshund. Name yours whatever you like. The name Tarry comes from the last four letters of "secretary": tary.

■ Where your data lives
To-dos, bookmarks, events, notes and chats are stored on a server in Seoul so your devices stay in sync. Archive files stay on the server until you delete them, and are deleted with your account. Files are encrypted in storage. The key is kept with your account on our server, so this is not end-to-end encryption. With AI on, what Tarry remembers about you stays on your PC only.

■ Price
Tarry is free. If you turn AI on, what the AI uses is paid to the AI company.
```

## 심사 메모에 넣을 것 (App Review notes / Play 테스트 안내)

- 로그인은 이메일로 받는 6자리 코드 방식이다. 심사자가 쓸 계정과 코드 받는 방법을 적는다.
- 할 일, 일정, 메모, 파일, 북마크는 PC 없이 로그인만으로 확인할 수 있다. AI는 선택 기능이고 PC 앱에서 켠다. 심사자가 켤 수 없으므로 도는 모습은 영상으로 준다.
- 후원 상품 3개는 소모성이고 열리는 기능이 없다.

## 출시 방식: 심사를 통과하면 바로 공개 (2026-12-20 결정)

업데이트는 심사를 통과하면 사람이 누르지 않아도 공개돼야 한다. 버전을 만들거나 심사에 넣을 때마다 아래를 지킨다.

- **App Store**: 출시 방식은 앱 전체 설정이 없고 버전마다 따로 정한다. 버전을 만들 때 `releaseType`을 `AFTER_APPROVAL`("이 버전을 자동으로 출시")로 넣고 `earliestReleaseDate`는 비워 둔다. `MANUAL`("수동으로 출시")과 `SCHEDULED`는 쓰지 않는다. 기본값을 믿지 않는다: 0.1.0, 0.1.1, 0.1.2는 모두 `MANUAL`로 만들어져서 승인 뒤에 따로 출시해야 했다.
- **심사에 넣기 직전 확인**: App Store Connect API의 `GET /v1/appStoreVersions/{id}?fields[appStoreVersions]=versionString,releaseType,earliestReleaseDate`의 답이 `AFTER_APPROVAL`과 `null`이어야 한다. 다르면 같은 주소에 `PATCH`로 `{"releaseType": "AFTER_APPROVAL", "earliestReleaseDate": null}`을 넣어 고친 뒤 제출한다.
- **Google Play**: 게시 개요의 관리형 게시를 꺼 둔다 ("승인이 완료되면 업데이트가 자동으로 게시됩니다"). 켜져 있으면 승인된 변경이 "게시"를 누를 때까지 멈춘다. 승인된 변경이 이미 기다리는 중에 끄면 그 변경이 바로 공개되니, 끄기 전에 무엇이 기다리는지 본다.
- **Play 프로덕션 버전**: 초안으로 저장만 하지 말고 검토까지 보낸다. 초안은 심사에 들어가지 않는다.
