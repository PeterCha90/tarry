import { act, fireEvent, screen, userEvent } from '@testing-library/react-native';
import { SURFACE, button, renderSurface, root } from '../test-utils/harness.js';
import { clampNumber, normalizeTime, snapToStep } from './inputs.js';

const model = (h: { store: { dataModel(id: string): unknown } }) => h.store.dataModel(SURFACE) as Record<string, any>;

/** Fixes "today" (only `Date` is faked; timers stay real, so userEvent and waitFor behave as usual). */
const pinToday = (now: Date) =>
  jest.useFakeTimers({
    now,
    doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
  });
afterEach(() => jest.useRealTimers());

describe('input helpers', () => {
  it('clampNumber / snapToStep', () => {
    expect(clampNumber(15, 0, 10)).toBe(10);
    expect(clampNumber(-1, 0, 10)).toBe(0);
    expect(clampNumber(5)).toBe(5);
    expect(snapToStep(0.30000000000000004, 0, 0.1)).toBe(0.3);
    expect(snapToStep(7, 0, 5)).toBe(5);
    expect(snapToStep(8, 0, 5)).toBe(10);
  });
  it('normalizeTime accepts 24h forms only', () => {
    expect(normalizeTime('0930')).toBe('09:30');
    expect(normalizeTime('9:30')).toBe('09:30');
    expect(normalizeTime('930')).toBe('09:30');
    expect(normalizeTime('2359')).toBe('23:59');
    expect(normalizeTime('2460')).toBeNull();
    expect(normalizeTime('12')).toBeNull();
  });
});

describe('buttons', () => {
  it('Button raises its action with resolved context and the data model for agent.send', async () => {
    const h = await renderSurface(
      [
        { id: 'root', component: 'Button', label: '보내기', variant: 'primary', action: { event: { name: 'agent.send', context: { who: { path: '/name' }, fixed: 'x' } } } },
      ],
      { data: { name: '태리' } },
    );
    await userEvent.press(screen.getByRole('button', { name: '보내기' }));
    expect(h.calls).toHaveLength(1);
    const { action, context } = h.calls[0]!;
    expect(action.event.name).toBe('agent.send');
    expect(context).toMatchObject({ surfaceId: SURFACE, componentId: 'root', name: 'agent.send', target: 'agent', values: { who: '태리', fixed: 'x' } });
    expect(context.payload).toEqual({
      action: 'agent.send',
      surfaceId: SURFACE,
      context: { who: '태리', fixed: 'x', dataModel: { name: '태리' } },
    });
  });

  it('classifies local actions (no agent payload)', async () => {
    const h = await renderSurface([button('root', '읽음', 'bookmark.markRead', { bookmarkId: 'b1' })]);
    await userEvent.press(screen.getByRole('button', { name: '읽음' }));
    expect(h.calls[0]?.context).toMatchObject({ target: 'local', name: 'bookmark.markRead', values: { bookmarkId: 'b1' } });
    expect(h.calls[0]?.context.payload).toBeUndefined();
  });

  it('memory.forget is an agent action', async () => {
    const h = await renderSurface([button('root', '잊기', 'memory.forget', { pagePath: 'a.md' })]);
    await userEvent.press(screen.getByRole('button', { name: '잊기' }));
    expect(h.calls[0]?.context.target).toBe('agent');
  });

  it('ignores a second press while the handler is still running', async () => {
    let finish: () => void = () => {};
    const h = await renderSurface([button('root', '전송')], {
      handler: () => new Promise<void>((resolve) => (finish = resolve)),
    });
    await userEvent.press(screen.getByRole('button', { name: '전송' }));
    await userEvent.press(screen.getByRole('button', { name: '전송' }));
    expect(h.calls).toHaveLength(1);
    await act(async () => finish());
    await userEvent.press(screen.getByRole('button', { name: '전송' }));
    expect(h.calls).toHaveLength(2);
  });

  it('survives a throwing or rejecting handler', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    await renderSurface([button('root', '실패')], { handler: () => Promise.reject(new Error('boom')) });
    await userEvent.press(screen.getByRole('button', { name: '실패' }));
    expect(screen.getByRole('button', { name: '실패' })).toBeOnTheScreen();
    warn.mockRestore();
  });

  it('IconButton exposes its label and ButtonGroup renders all buttons', async () => {
    const h = await renderSurface([
      { id: 'root', component: 'ButtonGroup', children: ['ib', 'b'] },
      { id: 'ib', component: 'IconButton', icon: 'plus', label: '추가', action: { event: { name: 'agent.send' } } },
      button('b', '확인'),
    ]);
    await userEvent.press(screen.getByRole('button', { name: '추가' }));
    expect(h.calls).toHaveLength(1);
    expect(screen.getByRole('button', { name: '확인' })).toBeOnTheScreen();
  });

  it('Button inside a List template resolves relative bindings', async () => {
    const h = await renderSurface(
      [
        { id: 'root', component: 'List', items: { path: '/rows' }, template: 'row' },
        { id: 'row', component: 'Button', label: '열기', action: { event: { name: 'todo.toggle', context: { todoId: { path: 'id' } } } } },
      ],
      { data: { rows: [{ id: 'a' }, { id: 'b' }] } },
    );
    const buttons = screen.getAllByRole('button', { name: '열기' });
    await userEvent.press(buttons[1]!);
    expect(h.calls[0]?.context.values).toEqual({ todoId: 'b' });
  });
});

describe('bound inputs write into the surface data model', () => {
  it('TextInput / TextArea', async () => {
    const h = await renderSurface([
      { id: 'root', component: 'Column', children: ['a', 'b'] },
      { id: 'a', component: 'TextInput', label: '이름', bind: '/f/name', placeholder: '입력' },
      { id: 'b', component: 'TextArea', label: '메모', bind: '/f/memo', rows: 4 },
    ]);
    await fireEvent.changeText(screen.getByLabelText('이름'), '태리');
    await fireEvent.changeText(screen.getByLabelText('메모'), '여러 줄\n메모');
    expect(model(h).f).toEqual({ name: '태리', memo: '여러 줄\n메모' });
    expect(screen.getByDisplayValue('태리')).toBeOnTheScreen();
  });

  it('shows values already in the data model', async () => {
    await renderSurface(root('TextInput', { label: '이름', bind: '/f/name' }), { data: { f: { name: '기존' } } });
    expect(screen.getByDisplayValue('기존')).toBeOnTheScreen();
  });

  it('Checkbox / Switch / CheckboxList / RadioList / SegmentedControl', async () => {
    const opts = [{ label: '가', value: 'a' }, { label: '나', value: 'b' }, { label: '다', value: 'c' }];
    const h = await renderSurface([
      { id: 'root', component: 'Column', children: ['cb', 'sw', 'cl', 'rl', 'sg'] },
      { id: 'cb', component: 'Checkbox', label: '동의', bind: '/v/cb' },
      { id: 'sw', component: 'Switch', label: '알림 켜기', bind: '/v/sw' },
      { id: 'cl', component: 'CheckboxList', options: opts, bind: '/v/cl' },
      { id: 'rl', component: 'RadioList', options: opts, bind: '/v/rl' },
      { id: 'sg', component: 'SegmentedControl', options: opts, bind: '/v/sg' },
    ]);
    await userEvent.press(screen.getByRole('checkbox', { name: '동의' }));
    expect(model(h).v.cb).toBe(true);
    await userEvent.press(screen.getByRole('checkbox', { name: '동의' }));
    expect(model(h).v.cb).toBe(false);

    await fireEvent(screen.getByLabelText('알림 켜기'), 'valueChange', true);
    expect(model(h).v.sw).toBe(true);

    const list = screen.getAllByRole('checkbox');
    // list[0] is 동의; options are 가 나 다
    await userEvent.press(list[3]!); // 다
    await userEvent.press(list[1]!); // 가
    expect(model(h).v.cl).toEqual(['a', 'c']); // catalog order, not tap order
    await userEvent.press(list[1]!);
    expect(model(h).v.cl).toEqual(['c']);

    const radios = screen.getAllByRole('radio');
    await userEvent.press(radios[1]!);
    expect(model(h).v.rl).toBe('b');
    await userEvent.press(radios[2]!);
    expect(model(h).v.rl).toBe('c');

    await userEvent.press(screen.getAllByRole('tab', { name: '나' })[0]!);
    expect(model(h).v.sg).toBe('b');
  });

  it('Select opens a sheet and stores the picked value', async () => {
    const h = await renderSurface(
      root('Select', { label: '카테고리', options: [{ label: '업무', value: 'work' }, { label: '개인', value: 'me' }], bind: '/s' }),
    );
    await userEvent.press(screen.getByRole('button', { name: /카테고리/ }));
    await userEvent.press(screen.getByRole('radio', { name: '개인' }));
    expect(model(h).s).toBe('me');
    expect(screen.getByText('개인')).toBeOnTheScreen(); // trigger shows the label
    expect(screen.queryByRole('radio', { name: '업무' })).toBeNull(); // sheet closed
  });

  it('MultiSelect toggles several values in catalog order', async () => {
    const h = await renderSurface(
      root('MultiSelect', { label: '태그', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }], bind: '/m' }),
    );
    await userEvent.press(screen.getByRole('button', { name: /태그/ }));
    await userEvent.press(screen.getByRole('checkbox', { name: 'B' }));
    await userEvent.press(screen.getByRole('checkbox', { name: 'A' }));
    expect(model(h).m).toEqual(['a', 'b']);
    await userEvent.press(screen.getByRole('button', { name: '완료' }));
    expect(screen.getByText('A, B')).toBeOnTheScreen();
  });

  it('NumberInput clamps with the stepper and parses typed numbers', async () => {
    const h = await renderSurface(root('NumberInput', { label: '개수', bind: '/n', min: 0, max: 3, step: 1 }), { data: { n: 2 } });
    await userEvent.press(screen.getByRole('button', { name: '개수 늘리기' }));
    expect(model(h).n).toBe(3);
    await userEvent.press(screen.getByRole('button', { name: '개수 늘리기' }));
    expect(model(h).n).toBe(3); // clamped at max
    await fireEvent.changeText(screen.getByLabelText('개수'), '1');
    expect(model(h).n).toBe(1);
    await fireEvent.changeText(screen.getByLabelText('개수'), '');
    expect(model(h).n).toBeUndefined();
  });

  it('Slider changes through accessibility actions and respects min / max / step', async () => {
    const h = await renderSurface(root('Slider', { label: '볼륨', bind: '/vol', min: 0, max: 10, step: 5 }), { data: { vol: 5 } });
    const slider = screen.getByRole('adjustable', { name: '볼륨' });
    await fireEvent(slider, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    expect(model(h).vol).toBe(10);
    await fireEvent(slider, 'accessibilityAction', { nativeEvent: { actionName: 'increment' } });
    expect(model(h).vol).toBe(10);
    await fireEvent(slider, 'accessibilityAction', { nativeEvent: { actionName: 'decrement' } });
    expect(model(h).vol).toBe(5);
  });

  it('DateInput picks a date from the calendar sheet', async () => {
    // the label leaves the year out only for the current year, so this needs a fixed "today"
    pinToday(new Date(2026, 11, 1, 12));
    const h = await renderSurface(root('DateInput', { label: '날짜', bind: '/d' }), { data: { d: '2026-12-05' } });
    await userEvent.press(screen.getByRole('button', { name: /날짜/ }));
    await userEvent.press(screen.getByRole('button', { name: '12월 20일' }));
    expect(model(h).d).toBe('2026-12-20');
    expect(screen.getByText('12월 20일 (일)')).toBeOnTheScreen();
  });

  it('DateInput can navigate months and clear the value', async () => {
    const h = await renderSurface(root('DateInput', { label: '날짜', bind: '/d' }), { data: { d: '2026-12-05' } });
    await userEvent.press(screen.getByRole('button', { name: /날짜/ }));
    await userEvent.press(screen.getByRole('button', { name: '다음 달' }));
    expect(screen.getByText('2027년 1월')).toBeOnTheScreen();
    await userEvent.press(screen.getAllByRole('button', { name: '1월 15일' })[0]!);
    expect(model(h).d).toBe('2027-01-15');
    await userEvent.press(screen.getByRole('button', { name: /날짜/ }));
    await userEvent.press(screen.getByRole('button', { name: '날짜 지우기' }));
    expect(model(h).d).toBeUndefined();
  });

  it('DateInput shows the year of a date outside the current year', async () => {
    pinToday(new Date(2027, 0, 1, 12));
    await renderSurface(root('DateInput', { label: '날짜', bind: '/d' }), { data: { d: '2026-12-20' } });
    expect(screen.getByText('2026년 12월 20일 (일)')).toBeOnTheScreen();
  });

  it('the calendar opens on the month of the value, not the month the card first rendered in', async () => {
    pinToday(new Date(2027, 2, 10, 12));
    await renderSurface(root('DateRangeInput', { label: '기간', bind: '/r' }), { data: { r: { start: '2026-12-05', end: '2027-01-10' } } });
    await userEvent.press(screen.getByRole('button', { name: /기간 시작/ }));
    expect(screen.getByText('2026년 12월')).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('button', { name: '닫기' }));
    await userEvent.press(screen.getByRole('button', { name: /기간 끝/ }));
    expect(screen.getByText('2027년 1월')).toBeOnTheScreen();
  });

  it('TimeInput normalizes typed digits and rejects invalid ones', async () => {
    const h = await renderSurface(root('TimeInput', { label: '시간', bind: '/t' }));
    await fireEvent.changeText(screen.getByLabelText('시간'), '0930');
    expect(model(h).t).toBe('09:30');
    await fireEvent.changeText(screen.getByLabelText('시간'), '2575');
    expect(model(h).t).toBe('09:30'); // invalid input does not overwrite
    expect(screen.getByText(/24시간 형식/)).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('시간'), '');
    expect(model(h).t).toBeUndefined();
  });

  it('DateTimeInput composes a local ISO string once both parts exist', async () => {
    const h = await renderSurface(root('DateTimeInput', { label: '약속', bind: '/dt' }), { data: { dt: undefined } });
    await userEvent.press(screen.getByRole('button', { name: /약속 날짜/ }));
    await userEvent.press(screen.getByRole('button', { name: '오늘 선택' }));
    expect(model(h)?.dt).toBeUndefined(); // time still missing
    await fireEvent.changeText(screen.getByLabelText('약속 시간'), '1430');
    expect(model(h).dt).toMatch(/^\d{4}-\d{2}-\d{2}T14:30:00\+09:00$/);
  });

  it('DateRangeInput keeps start <= end', async () => {
    const h = await renderSurface(root('DateRangeInput', { label: '기간', bind: '/r' }), { data: { r: { start: '2026-12-05', end: '2026-12-10' } } });
    await userEvent.press(screen.getByRole('button', { name: /기간 시작/ }));
    await userEvent.press(screen.getByRole('button', { name: '12월 20일' }));
    expect(model(h).r).toEqual({ start: '2026-12-20', end: '2026-12-20' });
  });

  it('FileInput uses the host picker and stores the file; without a picker it says so', async () => {
    const pickFile = jest.fn(async () => ({ uri: 'file:///a.png', name: 'a.png', size: 10, mimeType: 'image/png' }));
    const h = await renderSurface(root('FileInput', { label: '첨부', bind: '/file', accept: 'image/*' }), { pickFile });
    await userEvent.press(screen.getByRole('button', { name: /첨부 파일 고르기/ }));
    expect(pickFile).toHaveBeenCalledWith({ accept: 'image/*' });
    expect(model(h).file).toEqual({ uri: 'file:///a.png', name: 'a.png', size: 10, mimeType: 'image/png' });
    expect(screen.getByText('a.png')).toBeOnTheScreen();
    await userEvent.press(screen.getByRole('button', { name: '파일 빼기' }));
    expect(model(h).file).toBeUndefined();
  });

  it('FileInput without a host picker is disabled', async () => {
    await renderSurface(root('FileInput', { label: '첨부', bind: '/file' }));
    expect(screen.getByText(/파일을 고를 수 없어요/)).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /첨부 파일 고르기/ })).toBeDisabled();
  });
});

describe('Form', () => {
  const form = () => [
    { id: 'root', component: 'Form', children: ['name', 'memo'], submit: 'send' },
    { id: 'name', component: 'TextInput', label: '이름', bind: '/f/name', required: true },
    { id: 'memo', component: 'TextInput', label: '메모', bind: '/f/memo' },
    { id: 'send', component: 'Button', label: '제출', variant: 'primary', action: { event: { name: 'agent.send' } } },
  ];

  it('blocks submit while a required field is empty, then submits with the data model', async () => {
    const h = await renderSurface(form());
    await userEvent.press(screen.getByRole('button', { name: '제출' }));
    expect(h.calls).toHaveLength(0);
    expect(screen.getByText(/필수 항목을 입력해 주세요: 이름/)).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText('이름'), '태리');
    expect(screen.queryByText(/필수 항목을 입력해 주세요/)).toBeNull(); // error clears as soon as it is fixed
    await userEvent.press(screen.getByRole('button', { name: '제출' }));
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]?.context.payload?.context.dataModel).toEqual({ f: { name: '태리' } });
  });

  it('whitespace-only counts as empty', async () => {
    const h = await renderSurface(form(), { data: { f: { name: '   ' } } });
    await userEvent.press(screen.getByRole('button', { name: '제출' }));
    expect(h.calls).toHaveLength(0);
  });

  it('does not render the submit button twice', async () => {
    await renderSurface(form());
    expect(screen.getAllByRole('button', { name: '제출' })).toHaveLength(1);
  });
});
