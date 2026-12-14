import type { Copy } from './types';

/** Korean copy. Source and reasoning: copywriting/tarry/04-copy.md (change both together). */
export const ko: Copy = {
  locale: 'ko',
  meta: {
    title: '태리 Tarry. 일하는 게 다 보이는 AI 강아지 비서 앱',
    description: '할 일, 북마크, 일정을 맡아 주는 무료 AI 강아지 비서 앱 태리. 내 PC의 Claude Code나 Codex로 일하고(Ollama는 준비 중), 그 모습을 실시간으로 보여 줘요.',
  },
  brand: '태리',
  nav: {
    demo: '일하는 모습',
    name: '이름 이야기',
    faq: '자주 묻는 질문',
    cta: '무료로 시작하기',
    other: { label: 'English', href: '/en', lang: 'en' },
  },
  hero: {
    headline: '비서는 하나면 충분해요.\n일하는 게 다 보인다면요.',
    sub: '태리는 할 일, 북마크, 일정을 맡아 주는 강아지 비서예요. 찾고, 읽고, 쓰는 모습을 전부 보여 줘요. 귀여운데, 심지어 무료예요.',
    secondary: '일하는 모습 보기',
  },
  demo: {
    label: '태리 앱 화면을 옮긴 영상. 채팅에서 치과 일정을 부탁하면 Calendar 탭에, 보고서 쓰기를 부탁하면 Todo 탭에 저장돼요. 소리는 없어요.',
    caption: '채팅에서 부탁하면 Calendar 탭과 Todo 탭에 바로 저장돼요.',
  },
  problem: {
    title: 'AI 비서는 많아요. 저장한 결과를 보여 주는 비서는 없었어요.',
    body: '할 일도, 캘린더도, 북마크도 다 연결해 주죠. 그런데 돌아오는 건 저장했다는 말 한마디예요. 정말 들어갔는지, 맞게 들어갔는지는 그 앱을 열어 봐야 알 수 있었어요.',
    ask: '내일 오후 3시에 치과 일정 잡아줘',
    other: {
      label: '보통의 AI 비서',
      reply: '저장했어요.',
      hidden: '저장된 일정은 여기서 보이지 않아요',
      note: '정말 저장됐는지, 맞게 저장됐는지는 캘린더를 직접 열어 확인해야 해요.',
    },
    tarry: {
      label: '태리',
      reply: '내일 오후 3시로 잡아 뒀어요.',
      shot: { tab: 'Calendar 탭', alt: 'Calendar 탭 화면. 12월 9일 수요일에 치과 일정이 오후 3시부터 4시까지 저장되어 있어요.' },
      note: '일정은 Calendar 탭에, 할 일은 Todo 탭에 그대로 들어가 있어요. 틀렸다면 바로 알 수 있어요.',
    },
  },
  method: {
    title: '에이전트 하나로 하루를 맡기는 법',
    bullets: [
      {
        benefit: '사실 똑똑한 비서 하나만 잘써도 충분해요.',
        meaning: '여러 에이전트 만들고 방치하지 말고,\nTarry 한 번 키워보세요!',
      },
      {
        because: '폰으로 말해 두면 PC가 꺼져 있어도 요청이 쌓였다가 켜지면 처리돼서',
        benefit: '생각난 그 자리에서 말해 둘 수 있어요.',
        meaning: '집에 가서 다시 정리할 일이 없어요.',
      },
      {
        tag: 'Todo',
        because: '“금요일까지 보고서 쓰기” 한마디가 마감과 알림이 붙은 할 일이 돼서',
        benefit: '적으려고 앱을 열 필요가 없어요.',
        meaning: '마감 전날 밤에 혼자 떠올리고 놀랄 일이 없어요.',
        sample: { name: '보고서 쓰기', detail: '12월 11일 (금) 오후 6:00' },
      },
      {
        tag: 'Bookmark',
        because: '링크에 “저장해 줘”만 붙이면 제목, 썸네일, 분류까지 알아서 정리돼서',
        benefit: '나중에 볼 글을 다시 찾을 수 있어요.',
        meaning: '‘나에게 보내기’에 쌓아 두고 잊어버리는 일이 끝나요.',
        sample: { name: 'React 공식 문서', detail: 'react.dev', badge: '개발 > React' },
      },
      {
        tag: 'Calendar',
        because: '말로 잡은 일정이 Calendar 탭과 연결한 Google 캘린더에 같이 들어가서',
        benefit: '잡혔는지 바로 확인돼요.',
        meaning: '약속 당일에 ‘그거 넣었나?’ 하고 불안할 일이 없어요.',
        sample: { name: '치과', detail: '오후 3:00 - 오후 4:00', badge: 'Google 캘린더' },
      },
    ],
  },
  name: {
    title: '태리라는 이름은 여기서 왔어요',
    body: '비서를 뜻하는 영어 단어 secretary.\n그 마지막 네 글자 tary에서 태리(Tarry)라는 이름을 땄어요.',
    aside: '영어 tarry에는 머무르다라는 뜻도 있어요. 곁에 머무는 비서라고 읽어도 좋아요.',
  },
  dogs: {
    title: '얼굴도 이름도 직접 골라요',
    body: '시바부터 닥스훈트까지 열 마리가 기다려요. 이름은 마음대로 지어 주세요.',
    breeds: ['시바', '골든 리트리버', '골든두들', '달마시안', '허스키', '푸들', '코기', '비글', '보더 콜리', '닥스훈트'],
  },
  faq: {
    title: '자주 묻는 질문',
    items: [
      {
        q: '태리는 어떤 앱인가요?',
        a: '태리(Tarry)는 할 일, 북마크, 일정을 채팅으로 맡기는 무료 AI 비서 앱이에요. macOS와 Windows용 PC 앱, iPhone과 Android용 앱으로 준비하고 있어요. 일은 내 PC에 설치된 Claude Code나 Codex가 하고(Ollama 지원은 준비 중이에요), 태리는 찾고 읽고 쓰는 모습과 저장된 결과를 Todo, Bookmark, Calendar 탭에서 그대로 보여 줘요. 비서의 얼굴은 강아지 열 마리 중에서 고르고, 이름도 직접 지어요.',
      },
      {
        q: '정말 무료인가요?',
        a: '네. 태리 앱은 무료예요. 태리가 부리는 Claude Code나 Codex는 쓰던 요금제 그대로 쓰면 돼요. 무료로 쓸 수 있는 Ollama 지원은 준비 중이에요.',
      },
      {
        q: '쓰려면 뭐가 필요한가요?',
        a: 'PC에 Claude Code나 Codex가 깔려 있으면 돼요. Ollama 지원은 준비 중이에요. 태리 PC 앱을 설치하고 로그인하면 그 PC가 태리가 일하는 곳이 돼요.',
      },
      {
        q: '에이전트 하나로 정말 충분한가요?',
        a: '할 일, 북마크, 일정, 메모가 한 대화 안에 있어서 누구에게 시킬지 나눌 필요가 없어요. 일은 PC에 있는 AI가 하고, 태리는 그걸 한 곳에서 맡아 보여 줘요.',
      },
      {
        q: '내 기억과 데이터는 어디에 있나요?',
        a: '태리가 나에 대해 기억하는 내용은 내 PC에만 저장돼요. 채팅, 할 일, 북마크, 일정은 기기끼리 맞추려고 서울에 있는 서버에 저장돼요. 기기 사이로 보낸 파일은 모든 기기가 받으면 서버에서 지워져요.',
      },
      {
        q: 'PC가 꺼져 있으면 어떻게 되나요?',
        a: '부탁한 일은 쌓여 있다가 PC가 켜지면 차례대로 처리돼요. 할 일, 북마크, 일정을 직접 추가하고 고치는 건 PC가 꺼져 있어도 돼요.',
      },
      {
        q: '폰에서도 쓸 수 있나요?',
        a: '네. 폰에서 말하면 집에 있는 PC가 일하고, 그 모습이 폰에도 그대로 보여요. 대화도 기기마다 똑같이 이어져요.',
      },
    ],
  },
  start: {
    title: 'Mac과 Windows에서 바로 받을 수 있어요',
    body: 'Mac은 Apple 실리콘과 Intel 칩 모두 돼요. Windows는 64비트 Windows 10 이상에서 써요. 처음 열 때 \'Windows의 PC 보호\' 창이 뜨면 \'추가 정보\'를 누르고 \'실행\'을 고르면 돼요. iPhone, Android 앱은 준비하고 있어요.',
    platforms: { mac: 'macOS', windows: 'Windows', ios: 'iPhone', android: 'Android' },
    get: '받기',
    soon: '곧 출시',
    intel: 'Intel 칩 Mac이라면',
    intelGet: 'Intel용으로 받기',
  },
  footer: {
    contact: '문의',
    representative: '대표',
    businessNumber: '사업자등록번호',
    mailOrderNumber: '통신판매업 신고번호',
    privacy: '개인정보처리방침',
    terms: '이용약관',
    font: '제목 글꼴은 눈누 기초고딕이에요',
  },
  notFound: {
    title: '여기는 아무것도 없어요',
    body: '주소가 바뀌었거나 없는 페이지예요.',
    home: '처음으로 가기',
  },
};
