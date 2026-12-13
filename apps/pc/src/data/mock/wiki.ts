import { currentLanguage } from '../../i18n';
import type { WikiEdge, WikiNode, WikiNodeKind, WikiTopicKind } from '@tarry/shared';
import type { WikiPort } from '../ports';

const L = (ko: string, en: string): string => (currentLanguage() === 'en' ? en : ko);
const iso = (d: Date) => d.toISOString();
const addH = (d: Date, h: number) => new Date(d.getTime() + h * 3_600_000);

interface Seed {
  node: WikiNode;
  /** Topic ids this source page links to. */
  to?: string[];
  body?: string;
}

/** About 25 pages: eight topics of every kind, and the memos, journal entries, files and conversations that mention them. */
function seedWiki(now: Date): Seed[] {
  const topic = (slug: string, topicKind: WikiTopicKind, title: string, summary: string, hAgo: number): Seed => ({
    node: { id: `topics/${slug}`, kind: 'topic', topicKind, title, summary, updatedAt: iso(addH(now, -hAgo)) },
  });
  const src = (kind: Exclude<WikiNodeKind, 'topic'>, key: string, title: string, summary: string, hAgo: number, to: string[], body: string): Seed => ({
    node: { id: `sources/${kind}/${key}`, kind, title, summary, updatedAt: iso(addH(now, -hAgo)) },
    to: to.map((s) => `topics/${s}`),
    body,
  });
  return [
    topic('tokyo-trip', 'project', L('도쿄 여행', 'Tokyo trip'), L('내년 봄에 가려는 4박 5일 도쿄 여행.', 'A five-day Tokyo trip planned for next spring.'), 20),
    topic('minji', 'person', L('민지', 'Minji'), L('같이 여행을 가기로 한 친구.', 'The friend joining the trip.'), 40),
    topic('emart', 'place', L('이마트', 'E-Mart'), L('주말마다 장을 보는 마트.', 'The supermarket for weekend shopping.'), 90),
    topic('tarry-app', 'project', L('태리 앱', 'Tarry app'), L('지금 만들고 있는 개인 비서 앱.', 'The personal assistant app in the works.'), 5),
    topic('running', 'concept', L('달리기', 'Running'), L('주 3회 아침 달리기 습관.', 'A habit of running three mornings a week.'), 60),
    topic('cafe-momo', 'place', L('카페 모모', 'Cafe Momo'), L('집 근처에서 자주 가는 카페.', 'A cafe near home.'), 130),
    topic('budget', 'concept', L('여행 예산', 'Travel budget'), L('항공권, 숙소, 식비를 합친 총예산.', 'Flights, lodging and food together.'), 18),
    topic('japanese', 'concept', L('일본어 공부', 'Learning Japanese'), L('여행 전에 기초 회화를 익히는 중.', 'Picking up basic phrases before the trip.'), 70),
    src('memo', 'groceries', L('장보기 목록', 'Grocery list'), L('주말 장보기에 살 것들을 적은 메모.', 'Things to buy this weekend.'), 90, ['emart'], L('우유, 계란, 두부, 방울토마토.\n\n- 이마트에서 한꺼번에 사기', 'Milk, eggs, tofu, cherry tomatoes.\n\n- Buy everything at E-Mart')),
    src('memo', 'flight', L('항공권 가격 비교', 'Flight price check'), L('도쿄행 항공권 세 곳을 비교한 메모.', 'Three airlines compared for Tokyo.'), 22, ['tokyo-trip', 'budget'], L('왕복 기준으로 **38만 원**이 가장 쌌어요.\n\n1. 직항 오전편\n2. 경유 저녁편', 'Round trip, **KRW 380,000** was the cheapest.\n\n1. Direct morning flight\n2. Evening with a layover')),
    src('memo', 'hotel', L('도쿄 숙소 후보', 'Tokyo hotel shortlist'), L('시부야와 신주쿠의 숙소 두 곳.', 'Two hotels in Shibuya and Shinjuku.'), 19, ['tokyo-trip', 'budget'], L('시부야 호텔이 역에서 가까워요. 하루 12만 원 정도예요.', 'The Shibuya hotel is close to the station, about KRW 120,000 a night.')),
    src('memo', 'ideas', L('앱 아이디어 모음', 'App ideas'), L('타리에 넣고 싶은 기능 아이디어.', 'Feature ideas for Tarry.'), 6, ['tarry-app'], L('- 기억 지도\n- 보관소 검색\n- 주간 요약', '- Memory map\n- Archive search\n- Weekly digest')),
    src('memo', 'cafe', L('모모 신메뉴', 'Momo new menu'), L('카페 모모의 새 시즌 메뉴를 적어 둔 메모.', 'The new seasonal menu at Cafe Momo.'), 130, ['cafe-momo'], L('유자 라떼가 맛있었어요.', 'The yuzu latte was great.')),
    src('journal', 'd1', L('아침 달리기 5km', 'Morning 5k run'), L('처음으로 5km를 쉬지 않고 달린 날.', 'The first non-stop 5k.'), 30, ['running'], L('오늘은 쉬지 않고 5km를 뛰었다. 숨은 찼지만 기분이 좋았다.', 'Ran 5k without stopping today. Out of breath, but it felt great.')),
    src('journal', 'd2', L('민지랑 여행 계획', 'Planning with Minji'), L('민지와 일정을 대략 맞춘 하루.', 'Roughly lined up dates with Minji.'), 41, ['minji', 'tokyo-trip'], L('민지와 4월 첫째 주로 날짜를 잡기로 했다.', 'Minji and I settled on the first week of April.')),
    src('journal', 'd3', L('카페에서 작업한 날', 'Working from the cafe'), L('모모에서 앱 작업을 한 오후.', 'An afternoon of app work at Momo.'), 128, ['cafe-momo', 'tarry-app'], L('조용해서 집중이 잘 됐다.', 'Quiet enough to focus.')),
    src('journal', 'd4', L('일본어 첫 수업', 'First Japanese lesson'), L('히라가나를 다 외웠다.', 'Memorized all of hiragana.'), 72, ['japanese'], L('히라가나 마흔여섯 자를 다 외웠다.', 'Memorized all forty-six hiragana.')),
    src('journal', 'd5', L('무릎이 조금 아픈 날', 'Sore knee'), L('달리기 후 무릎이 뻐근했던 기록.', 'A sore knee after a run.'), 55, ['running'], L('내일은 쉬고 스트레칭을 해야겠다.', 'Rest tomorrow and stretch.')),
    src('file', 'itinerary', L('도쿄 일정표.pdf', 'Tokyo itinerary.pdf'), L('날짜별로 정리한 도쿄 일정표.', 'The Tokyo plan, day by day.'), 17, ['tokyo-trip'], L('1일차 도착 · 시부야\n2일차 아사쿠사', 'Day 1: arrive, Shibuya\nDay 2: Asakusa')),
    src('file', 'receipt', L('영수증 모음.zip', 'Receipts.zip'), L('이번 달 영수증을 묶은 파일.', 'This month\'s receipts.'), 95, ['emart', 'budget'], L('압축 파일이라 내용은 읽지 않았어요.', 'An archive, so its contents were not read.')),
    src('file', 'spec', L('타리 기획서.md', 'Tarry spec.md'), L('앱의 기능과 화면을 정리한 기획서.', 'Features and screens of the app.'), 8, ['tarry-app'], L('# 기획서\n\n기억 화면은 지식 그래프로 보여줘요.', '# Spec\n\nThe memory screen shows a knowledge graph.')),
    src('chat', 'c1', L('도쿄 숙소 추천해 줘', 'Recommend a hotel in Tokyo'), L('시부야 숙소를 같이 골라 본 대화.', 'Picking a Shibuya hotel together.'), 21, ['tokyo-trip', 'budget'], L('시부야 근처 숙소 두 곳을 비교했어요.', 'We compared two hotels near Shibuya.')),
    src('chat', 'c2', L('달리기 루틴 짜기', 'Building a running routine'), L('주 3회 달리기 루틴을 짠 대화.', 'Setting up a three-day routine.'), 58, ['running'], L('월, 수, 금 아침으로 정했어요.', 'Mon, Wed and Fri mornings.')),
    src('chat', 'c3', L('일본어 인사말', 'Japanese greetings'), L('여행에서 쓸 인사말을 배운 대화.', 'Greetings for the trip.'), 69, ['japanese', 'tokyo-trip'], L('"고맙습니다"는 아리가토예요.', '"Thank you" is arigato.')),
    src('chat', 'c4', L('이번 주 일정 알려줘', 'What is on this week?'), L('이번 주 일정을 확인한 대화.', 'Checking this week\'s schedule.'), 2, [], L('수요일 오전에 회의가 있어요.', 'A meeting on Wednesday morning.')),
    src('memo', 'lonely', L('아무데도 안 이어진 메모', 'A memo with no links'), L('어느 주제와도 이어지지 않은 짧은 메모.', 'A short memo that fits no topic.'), 300, [], L('그냥 적어 둔 생각.', 'Just a passing thought.')),
  ];
}

export interface MockWikiOptions {
  /** Seed the demo graph (otherwise the wiki starts empty). */
  demo: boolean;
  now: () => Date;
  wait: () => Promise<void>;
  /** Throws while the Core is offline or memory is off. */
  requireCore: () => void;
  /** Sources the Core still has to read; > 0 shows as "syncing". */
  pending?: number;
}

export function createMockWiki(o: MockWikiOptions): WikiPort {
  const seeds = o.demo ? seedWiki(o.now()) : [];
  let nodes: WikiNode[] = seeds.map((s) => s.node);
  let edges: WikiEdge[] = seeds.flatMap((s) => (s.to ?? []).map((to) => ({ from: s.node.id, to })));
  const bodies = new Map(seeds.map((s) => [s.node.id, s.body ?? '']));
  const byId = (id: string) => nodes.find((n) => n.id === id);

  return {
    async graph() {
      await o.wait();
      o.requireCore();
      const pending = o.pending ?? 0;
      return {
        nodes: [...nodes],
        edges: [...edges],
        stats: {
          sources: nodes.filter((n) => n.kind !== 'topic').length,
          topics: nodes.filter((n) => n.kind === 'topic').length,
          pending,
          syncing: pending > 0,
          lastSyncAt: nodes.length ? o.now().toISOString() : null,
        },
      };
    },
    async page(id) {
      await o.wait();
      o.requireCore();
      const node = byId(id);
      if (!node) throw new Error(L('페이지를 찾을 수 없어요', 'Page not found'));
      const pick = (ids: string[]) => ids.map(byId).filter((n): n is WikiNode => !!n);
      // like the runtime: the body is the source text only; title, summary and link sections arrive as fields
      const body = node.kind === 'topic' ? '' : (bodies.get(id) ?? '');
      return {
        ...node,
        body,
        links: pick(edges.filter((e) => e.from === id).map((e) => e.to)),
        backlinks: pick(edges.filter((e) => e.to === id).map((e) => e.from)),
      };
    },
    async search(query) {
      await o.wait();
      o.requireCore();
      const needle = query.trim().toLowerCase();
      if (!needle) return [];
      return nodes.filter((n) => `${n.title} ${n.summary ?? ''}`.toLowerCase().includes(needle));
    },
    async forget(id) {
      await o.wait();
      o.requireCore();
      nodes = nodes.filter((n) => n.id !== id);
      edges = edges.filter((e) => e.from !== id && e.to !== id);
    },
  };
}
