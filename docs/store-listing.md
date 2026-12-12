# 스토어 등록 문구 (App Store, Google Play)

홈페이지 문구(`apps/web/src/content/copy.ko.ts`, `copy.en.ts`)에서 가져왔다. 문구를 바꾸면 홈페이지와 같이 바꾼다.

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

**부제** (30자): 일하는 게 다 보이는 AI 강아지 비서

**프로모션 텍스트** (170자):

채팅으로 부탁하면 할 일은 Todo 탭에, 일정은 Calendar 탭에, 링크는 Bookmark 탭에 바로 들어가요. 저장된 결과를 그 자리에서 확인하세요.

**키워드** (100자, 쉼표로 구분):

AI비서,할일,투두,북마크,일정,캘린더,강아지,비서,에이전트,리마인더,생산성,메모,챗봇

**설명**:

```
비서는 하나면 충분해요. 일하는 게 다 보인다면요.

태리(Tarry)는 할 일, 북마크, 일정을 채팅으로 맡기는 AI 강아지 비서예요. 찾고, 읽고, 쓰는 모습을 전부 보여 주고, 저장한 결과는 Todo, Bookmark, Calendar 탭에 그대로 들어가요.

■ 저장했다는 말 대신 저장된 결과
보통의 AI 비서는 "저장했어요" 한마디로 끝나요. 정말 들어갔는지는 그 앱을 열어 봐야 알 수 있죠. 태리는 일정을 Calendar 탭에, 할 일을 Todo 탭에 넣고 바로 보여 줘요. 틀렸다면 그 자리에서 알 수 있어요.

■ 말 한마디면 돼요
· "금요일까지 보고서 쓰기" 한마디가 마감과 알림이 붙은 할 일이 돼요.
· 링크에 "저장해 줘"만 붙이면 제목, 썸네일, 분류까지 정리된 북마크가 돼요.
· 말로 잡은 일정이 Calendar 탭과 연결한 Google 캘린더에 같이 들어가요.

■ 생각난 그 자리에서
폰으로 말해 두면 PC가 꺼져 있어도 요청이 쌓였다가, PC가 켜지면 차례대로 처리돼요. 할 일, 북마크, 일정을 직접 추가하고 고치는 건 PC가 꺼져 있어도 돼요.

■ 얼굴도 이름도 직접 골라요
시바부터 닥스훈트까지 강아지 열 마리가 기다려요. 이름은 마음대로 지어 주세요.

■ 쓰려면 필요한 것
태리가 AI로 일하려면 Claude Code나 Codex가 설치된 PC와 태리 PC 앱이 필요해요. Ollama 지원은 준비 중이에요. PC 앱에 같은 계정으로 로그인하면 그 PC가 태리가 일하는 곳이 되고, 폰에서 부탁하면 PC가 일하는 모습이 폰에도 그대로 보여요.

■ 내 데이터가 있는 곳
태리가 나에 대해 기억하는 내용은 내 PC에만 저장돼요. 채팅, 할 일, 북마크, 일정은 기기끼리 맞추려고 서울에 있는 서버에 저장돼요. 기기 사이로 보낸 파일은 서버에 길어도 48시간만 머물러요.

■ 가격
태리 앱은 무료예요. 마음에 드셨다면 앱 안에서 개발자를 응원할 수 있어요. 응원해도 열리는 기능은 없어요.

태리라는 이름은 비서를 뜻하는 영어 단어 secretary의 마지막 네 글자 tary에서 왔어요.
```

## English

**Name** (30): Tarry

**Subtitle** (30): The AI dog assistant you watch

**Promotional text** (170):

Ask in chat and the to-do lands in the Todo tab, the event in the Calendar tab, the link in the Bookmark tab. Check the saved result right there.

**Keywords** (100, comma separated):

AI assistant,to-do,todo,bookmark,calendar,schedule,dog,agent,reminder,productivity,notes,chat

**Description**:

```
One assistant is enough, when you can watch it work.

Tarry is an AI dog assistant for your to-dos, bookmarks and calendar. You ask in chat, it shows you the searching, reading and writing as it happens, and the result lands in the Todo, Bookmark and Calendar tabs.

■ The saved result, not just "saved"
Most AI assistants answer "Saved." and you have to open another app to see whether it is really there. Tarry puts the event in the Calendar tab and the to-do in the Todo tab and shows it to you. If it got something wrong, you see it right away.

■ One sentence is enough
· "Write the report by Friday" becomes a to-do with a due date and a reminder.
· Add "save this" to a link and it becomes a bookmark with a title, a thumbnail and a category.
· An event you ask for goes into the Calendar tab and the Google Calendar you connected.

■ Say it when you think of it
Ask from your phone even when your PC is off. Requests wait and are handled in order once the PC is on. Adding and editing to-dos, bookmarks and events yourself works with the PC off.

■ Pick the face and the name
Ten dogs are waiting, from a Shiba to a Dachshund. Name yours whatever you like.

■ What you need
For the AI work, Tarry needs a PC with Claude Code or Codex installed, and the Tarry PC app. Ollama support is coming soon. Sign in to the PC app with the same account and that PC becomes where Tarry works. Ask from your phone and you see the PC's work on the phone too.

■ Where your data lives
What Tarry remembers about you stays on your PC only. Chats, to-dos, bookmarks and events are stored on a server in Seoul so your devices stay in sync. Files sent between devices stay on the server for 48 hours at most.

■ Price
Tarry is free. If you like it, you can support the developer inside the app. Supporting unlocks nothing.

The name comes from the last four letters of "secretary": tary.
```

## 심사 메모에 넣을 것 (App Review notes / Play 테스트 안내)

- 로그인은 이메일로 받는 6자리 코드 방식이다. 심사자가 쓸 계정과 코드 받는 방법을 적는다.
- AI 기능은 PC 앱과 짝을 이뤄야 돈다. PC 없이 볼 수 있는 것(할 일, 북마크, 일정 직접 추가)과 PC와 함께 도는 모습(영상)을 같이 준다.
- 후원 상품 3개는 소모성이고 열리는 기능이 없다.
