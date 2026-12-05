import { act, screen, userEvent } from '@testing-library/react-native';
import { formatCell, pageWindow } from './lists.js';
import { SURFACE, button, renderSurface, root } from '../test-utils/harness.js';

describe('feedback', () => {
  it('Banner shows tone, title, body and an action child', async () => {
    const h = await renderSurface([
      { id: 'root', component: 'Banner', tone: 'warning', title: '주의', body: '디스크가 거의 찼어요', action: 'b' },
      button('b', '정리하기'),
    ]);
    expect(screen.getByRole('alert')).toBeOnTheScreen();
    expect(screen.getByText('디스크가 거의 찼어요')).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('button', { name: '정리하기' }));
    expect(h.calls).toHaveLength(1);
  });

  it('ProgressBar clamps, reads bindings and exposes accessibility value', async () => {
    await renderSurface(root('ProgressBar', { value: { path: '/p' }, label: '업로드' }), { data: { p: 140 } });
    const bar = screen.getByRole('progressbar', { name: '업로드' });
    expect(bar.props.accessibilityValue).toMatchObject({ min: 0, max: 100, now: 100 });
    expect(screen.getByText('100%')).toBeOnTheScreen();
  });

  it('ProgressBar follows data model updates', async () => {
    const h = await renderSurface(root('ProgressBar', { value: { path: '/p' }, label: '진행' }), { data: { p: 10 } });
    expect(screen.getByText('10%')).toBeOnTheScreen();
    await act(async () => {
      h.store.setData(SURFACE, '/p', 55);
    });
    expect(screen.getByText('55%')).toBeOnTheScreen();
  });

  it('Spinner, Skeleton, StatusDot', async () => {
    await renderSurface([
      { id: 'root', component: 'Column', children: ['sp', 'sk', 'st'] },
      { id: 'sp', component: 'Spinner', label: '생각 중' },
      { id: 'sk', component: 'Skeleton', lines: 4 },
      { id: 'st', component: 'StatusDot', status: 'online', label: 'Core PC' },
    ]);
    expect(screen.getByText('생각 중')).toBeOnTheScreen();
    expect(screen.getByLabelText('Core PC, 온라인')).toBeOnTheScreen();
    expect(screen.getAllByLabelText('불러오는 중').length).toBeGreaterThan(0);
  });

  it('Timer counts down to `until` and up from `since`', async () => {
    const future = new Date(Date.now() + 3_725_000).toISOString();
    const past = new Date(Date.now() - 125_000).toISOString();
    await renderSurface([
      { id: 'root', component: 'Column', children: ['a', 'b'] },
      { id: 'a', component: 'Timer', until: future },
      { id: 'b', component: 'Timer', since: past },
    ]);
    expect(screen.getByLabelText(/남은 시간 01:0[0-3]:\d\d/)).toBeOnTheScreen();
    expect(screen.getByLabelText(/경과 시간 02:0\d/)).toBeOnTheScreen();
  });

  it('Timer past its deadline says it is over', async () => {
    await renderSurface(root('Timer', { until: new Date(Date.now() - 5000).toISOString() }));
    expect(screen.getByText('종료됐어요')).toBeOnTheScreen();
    expect(screen.getByText('00:00')).toBeOnTheScreen();
  });

  it('Stepper announces each step state', async () => {
    await renderSurface(
      root('Stepper', { steps: [{ label: '접수', state: 'done' }, { label: '처리', state: 'current' }, { label: '완료', state: 'todo' }] }),
    );
    expect(screen.getByLabelText('1단계 접수, 완료')).toBeOnTheScreen();
    expect(screen.getByLabelText('2단계 처리, 진행 중')).toBeOnTheScreen();
    expect(screen.getByLabelText('3단계 완료, 대기')).toBeOnTheScreen();
  });

  it('InfoTip opens its text in a sheet (reduced)', async () => {
    await renderSurface(root('InfoTip', { text: '이건 도움말이에요' }));
    expect(screen.queryByText('이건 도움말이에요')).toBeNull();
    await userEvent.press(screen.getByRole('button', { name: '도움말 보기' }));
    expect(screen.getByText('이건 도움말이에요')).toBeOnTheScreen();
  });
});

describe('lists', () => {
  it('List renders the template once per item with relative bindings', async () => {
    await renderSurface(
      [
        { id: 'root', component: 'List', items: { path: '/people' }, template: 'row' },
        { id: 'row', component: 'Text', text: { path: 'name' } },
      ],
      { data: { people: [{ name: '가' }, { name: '나' }, { name: '다' }] } },
    );
    for (const n of ['가', '나', '다']) expect(screen.getByText(n)).toBeOnTheScreen();
  });

  it('List pages long data with a "더 보기" button', async () => {
    const people = Array.from({ length: 45 }, (_, i) => ({ name: `사람${i}` }));
    await renderSurface(
      [
        { id: 'root', component: 'List', items: { path: '/people' }, template: 'row' },
        { id: 'row', component: 'Text', text: { path: 'name' } },
      ],
      { data: { people } },
    );
    expect(screen.getByText('사람19')).toBeOnTheScreen();
    expect(screen.queryByText('사람20')).toBeNull();
    await userEvent.press(screen.getByRole('button', { name: '25개 더 보기' }));
    expect(screen.getByText('사람39')).toBeOnTheScreen();
    expect(screen.queryByText('사람40')).toBeNull();
    await userEvent.press(screen.getByRole('button', { name: '5개 더 보기' }));
    expect(screen.getByText('사람44')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /더 보기/ })).toBeNull();
  });

  it('List with literal items and a missing binding render safely', async () => {
    await renderSurface(root('List', { items: { path: '/none' }, template: 'row' }, [{ id: 'row', component: 'Text', text: 'x' }]));
    expect(screen.queryByText('x')).toBeNull();
  });

  it('formatCell covers every Table format', () => {
    expect(formatCell(1234567, 'number')).toBe('1,234,567');
    expect(formatCell(12.5, 'percent')).toBe('12.5%');
    expect(formatCell(3500, 'currency')).toBe('3,500원');
    expect(formatCell('2030-12-05', 'date')).toBe('2030년 12월 5일 (목)');
    expect(formatCell(null, 'text')).toBe('-');
    expect(formatCell('abc', 'number')).toBe('abc');
    expect(formatCell('x', 'badge')).toBe('x');
  });

  it('Table renders headers, formatted cells, bars and expands on demand', async () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({ name: `행${i}`, amount: (i + 1) * 1000, share: i }));
    await renderSurface(
      root('Table', {
        columns: [
          { key: 'name', label: '이름' },
          { key: 'amount', label: '금액', format: 'currency' },
          { key: 'share', label: '비중', format: 'bar' },
        ],
        rows: { path: '/rows' },
        maxRows: 5,
      }),
      { data: { rows } },
    );
    expect(screen.getByText('이름')).toBeOnTheScreen();
    expect(screen.getByText('1,000원')).toBeOnTheScreen();
    expect(screen.getByText('행4')).toBeOnTheScreen();
    expect(screen.queryByText('행5')).toBeNull();
    await userEvent.press(screen.getByRole('button', { name: '20개 더 보기' }));
    expect(screen.getByText('행24')).toBeOnTheScreen();
  });

  it('Table with no rows says so', async () => {
    await renderSurface(root('Table', { columns: [{ key: 'a', label: 'A' }], rows: [] }));
    expect(screen.getByText('표시할 데이터가 없어요')).toBeOnTheScreen();
  });

  it('TreeList expands and collapses nodes', async () => {
    await renderSurface(
      root('TreeList', { nodes: [{ label: '폴더', children: [{ label: '하위', children: [{ label: '손자' }] }] }, { label: '파일' }] }),
    );
    expect(screen.getByText('하위')).toBeOnTheScreen(); // top level starts open
    expect(screen.queryByText('손자')).toBeNull();
    await userEvent.press(screen.getByRole('button', { name: /하위, 접힘/ }));
    expect(screen.getByText('손자')).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('button', { name: /폴더, 펼침/ }));
    expect(screen.queryByText('하위')).toBeNull();
  });

  it('pageWindow centres on the page and stays in range', () => {
    expect(pageWindow(1, 10)).toEqual([1, 2, 3, 4, 5]);
    expect(pageWindow(5, 10)).toEqual([3, 4, 5, 6, 7]);
    expect(pageWindow(10, 10)).toEqual([6, 7, 8, 9, 10]);
    expect(pageWindow(1, 3)).toEqual([1, 2, 3]);
  });

  it('Pagination writes a bound page into the data model', async () => {
    const h = await renderSurface(root('Pagination', { page: { path: '/page' }, total: 4 }), { data: { page: 1 } });
    await userEvent.press(screen.getByRole('button', { name: '다음 쪽' }));
    expect((h.store.dataModel(SURFACE) as { page: number }).page).toBe(2);
    await userEvent.press(screen.getByRole('button', { name: '4쪽' }));
    expect((h.store.dataModel(SURFACE) as { page: number }).page).toBe(4);
    expect(screen.getByRole('button', { name: '다음 쪽' })).toBeDisabled();
  });

  it('Pagination with a literal page keeps local state', async () => {
    await renderSurface(root('Pagination', { page: 1, total: 3 }));
    expect(screen.getByRole('button', { name: '이전 쪽' })).toBeDisabled();
    await userEvent.press(screen.getByRole('button', { name: '다음 쪽' }));
    expect(screen.getByRole('button', { name: '2쪽' })).toBeSelected();
  });
});
