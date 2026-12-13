/** A believable sample wiki for mock mode and tests: ten topics and fifteen sources that mention them. */
import { wikiSlug, wikiSourceId, wikiTopicId, type WikiEdge, type WikiNode, type WikiSourceKind, type WikiTopicKind } from '@tarry/shared';

export interface MockWiki {
  nodes: WikiNode[];
  edges: WikiEdge[];
  /** What `wiki_page` returns as `body`: a source page's text; topic pages have none (their summary and backlinks say it all). */
  bodies: Record<string, string>;
}

const DAY = 86_400_000;

export function seedWiki(now: number): MockWiki {
  const iso = (daysAgo: number) => new Date(now - daysAgo * DAY).toISOString();
  const nodes: WikiNode[] = [];
  const edges: WikiEdge[] = [];
  const bodies: Record<string, string> = {};

  const topic = (title: string, topicKind: WikiTopicKind, summary: string, daysAgo: number) => {
    const id = wikiTopicId(wikiSlug(title));
    nodes.push({ id, title, kind: 'topic', topicKind, summary, updatedAt: iso(daysAgo) });
    return id;
  };
  const source = (kind: WikiSourceKind, key: string, title: string, summary: string, daysAgo: number, about: string[], text: string) => {
    const id = wikiSourceId(kind, key);
    nodes.push({ id, title, kind, summary, updatedAt: iso(daysAgo) });
    for (const to of about) {
      edges.push({ from: id, to });
    }
    bodies[id] = text;
    return id;
  };

  const jisu = topic('지수', 'person', '대학 때부터 친한 친구. 이번 달에 같이 제주도에 가기로 했어요.', 1);
  const mom = topic('엄마', 'person', '매주 일요일 저녁에 전화하는 가족.', 4);
  const emart = topic('이마트', 'place', '주말마다 장을 보는 마트.', 2);
  const dentist = topic('강남 치과', 'place', '정기검진을 받는 치과. 오후 3시 이후가 편해요.', 6);
  const jeju = topic('제주도', 'place', '1월에 지수와 가는 여행지.', 1);
  const tarry = topic('Tarry 앱', 'project', '직접 만들고 있는 개인 비서 앱.', 0);
  const move = topic('이사 준비', 'project', '3월 이사를 위한 체크리스트와 견적 정리.', 3);
  const health = topic('건강 관리', 'concept', '운동, 검진, 수면 기록을 모아 둔 주제.', 2);
  const books = topic('독서', 'concept', '읽고 있는 책과 독서 습관.', 5);
  const macbook = topic('맥북', 'thing', '작업용 노트북. 배터리 교체를 알아보는 중.', 8);

  source('memo', 'a1', '장보기 목록', '주말 장보기에 살 것들을 적은 메모.', 1, [emart], '우유, 계란, 현미밥, 방울토마토.\n\n- 토요일 오전에 **이마트**에서 한 번에 사기\n- 행사 품목이면 휴지도 같이');
  source('memo', 'a2', '치과 예약', '다음 정기검진은 3주 뒤 목요일 오후 3시.', 3, [dentist, health], '예약 변경은 전화로만 가능해요.\n\n스케일링도 같이 받을지 물어보기.');
  source('memo', 'a3', '제주 여행 아이디어', '지수와 숙소는 애월, 렌터카는 3일 빌리기.', 2, [jeju, jisu], '가고 싶은 곳\n\n1. 협재 해변\n2. 오설록\n3. 동문시장\n\n비행기는 금요일 저녁 출발이 좋겠어요.');
  source('memo', 'a4', '이사 견적 비교', '세 곳에서 받은 견적을 비교한 메모.', 4, [move], '| 업체 | 견적 |\n| --- | --- |\n| A | 85만원 |\n| B | 92만원 |\n| C | 78만원 |\n\nC는 사다리차 비용이 따로예요.');
  source('memo', 'a5', '읽을 책', '올해 읽고 싶은 책 다섯 권.', 6, [books], '- 아주 작은 습관의 힘\n- 숨결이 바람 될 때\n- 사피엔스 (다시 읽기)');

  source('journal', 'b1', '일요일 저녁 통화', '엄마와 한 시간 통화. 김장 이야기를 들었어요.', 4, [mom], '엄마가 올해는 김장을 조금만 하신대요. 다음 주말에 내려가서 돕기로 했어요.');
  source('journal', 'b2', '러닝 기록', '5km를 31분에 달렸어요.', 2, [health], '오늘은 한강 쪽으로 뛰었어요. 무릎이 조금 뻐근해서 스트레칭을 길게 했어요.');
  source('journal', 'b3', '앱 아이디어 정리', '기억 화면을 그래프로 보여주면 어떨까 생각했어요.', 0, [tarry], '메모와 대화가 서로 어떻게 이어지는지 한눈에 보이면 좋겠어요. 주제를 중심으로 모이게 하기.');
  source('journal', 'b4', '이사 후 방 배치', '책상은 창가에, 책장은 침대 옆.', 3, [move, books], '책장이 커서 거실로 빼는 것도 생각해 보기.');

  source('file', 'c1', '이사 견적서.pdf', 'C업체의 견적서 PDF.', 4, [move], '견적서 PDF를 보관소에 올려 둔 파일이에요. 총 78만원, 사다리차 별도.');
  source('file', 'c2', '건강검진 결과.pdf', '작년 건강검진 결과 요약.', 20, [health], '혈압과 콜레스테롤 수치가 정상 범위였어요. 비타민 D가 조금 낮았어요.');
  source('file', 'c3', '맥북 영수증.png', '맥북 구입 영수증 사진.', 40, [macbook], '2년 전 구입한 맥북 영수증이에요. 보증 기간은 지났어요.');

  source('chat', 'd1', '제주도 렌터카 추천', '렌터카 업체와 보험 선택을 같이 알아봤어요.', 2, [jeju, jisu], '자차 보험은 완전 자차가 마음 편하다고 정리했어요. 전기차는 충전이 번거로울 수 있어요.');
  source('chat', 'd2', '맥북 배터리 교체', '공식 서비스센터 비용과 시간을 정리했어요.', 8, [macbook], '배터리 교체는 하루 정도 걸리고 비용은 모델에 따라 달라요. 백업을 먼저 하라고 안내했어요.');
  source('chat', 'd3', '앱 구조 이야기', 'Tarry 앱의 데이터 흐름을 같이 정리한 대화.', 1, [tarry], 'Core PC가 에이전트를 돌리고 폰은 작업 요청만 보내는 구조로 정리했어요.');

  return { nodes, edges, bodies };
}
