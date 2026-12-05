import { act, fireEvent, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { resolvePointer } from '@tarry/a2ui';
import { describe, expect, it, vi } from 'vitest';
import { isoToLocalInput, localInputToIso } from './components/inputs.js';
import { agentAction, renderComponent, renderSurface, makeStore, SID } from './test/helpers.js';

const model = (store: ReturnType<typeof makeStore>, path: string) => resolvePointer(store.getSurface(SID)!.dataModel, path);
const opts = [
  { label: '사과', value: 'apple' },
  { label: '배', value: 'pear' },
];

describe('input binding', () => {
  it('TextInput writes to the data model and reflects external changes', async () => {
    const { store } = renderComponent({ component: 'TextInput', label: '이름', bind: '/f/name' }, [], { f: { name: '처음' } });
    const input = screen.getByLabelText('이름');
    expect(input).toHaveValue('처음');
    await userEvent.clear(input);
    await userEvent.type(input, '타리');
    expect(model(store, '/f/name')).toBe('타리');
    act(() => {
      store.setData(SID, '/f/name', '외부');
    });
    expect(input).toHaveValue('외부');
  });

  it('TextInput marks required fields', () => {
    renderComponent({ component: 'TextInput', label: '이름', bind: '/n', required: true });
    expect(screen.getByLabelText(/이름/)).toBeRequired();
  });

  it('TextArea, Checkbox and Switch bind', async () => {
    const { store } = renderComponent(
      { component: 'Column', children: ['t', 'c', 's'] },
      [
        { id: 't', component: 'TextArea', label: '메모', bind: '/m' },
        { id: 'c', component: 'Checkbox', label: '동의', bind: '/ok' },
        { id: 's', component: 'Switch', label: '알림', bind: '/on' },
      ],
    );
    await userEvent.type(screen.getByLabelText('메모'), '안녕');
    await userEvent.click(screen.getByRole('checkbox', { name: '동의' }));
    await userEvent.click(screen.getByRole('switch', { name: '알림' }));
    expect(model(store, '/m')).toBe('안녕');
    expect(model(store, '/ok')).toBe(true);
    expect(model(store, '/on')).toBe(true);
    await userEvent.click(screen.getByRole('checkbox', { name: '동의' }));
    expect(model(store, '/ok')).toBe(false);
  });

  it('NumberInput stores numbers, keeps partial input, and clears to undefined', async () => {
    const { store } = renderComponent({ component: 'NumberInput', label: '수량', bind: '/n', min: 0, max: 9 });
    const input = screen.getByLabelText('수량');
    await userEvent.type(input, '12');
    expect(model(store, '/n')).toBe(12);
    await userEvent.clear(input);
    expect(model(store, '/n')).toBeUndefined();
  });

  it('Select binds a single value', async () => {
    const { store } = renderComponent({ component: 'Select', label: '과일', options: opts, bind: '/fruit' });
    await userEvent.selectOptions(screen.getByLabelText('과일'), '배');
    expect(model(store, '/fruit')).toBe('pear');
  });

  it('RadioList and SegmentedControl bind a single value', async () => {
    const { store } = renderComponent(
      { component: 'Column', children: ['r', 's'] },
      [
        { id: 'r', component: 'RadioList', options: opts, bind: '/r' },
        { id: 's', component: 'SegmentedControl', options: opts, bind: '/s' },
      ],
    );
    const radios = screen.getAllByRole('radio', { name: '배' });
    await userEvent.click(radios[0]!);
    await userEvent.click(radios[1]!);
    expect(model(store, '/r')).toBe('pear');
    expect(model(store, '/s')).toBe('pear');
  });

  it('CheckboxList and MultiSelect bind arrays', async () => {
    const { store } = renderComponent(
      { component: 'Column', children: ['c', 'm'] },
      [
        { id: 'c', component: 'CheckboxList', options: opts, bind: '/c' },
        { id: 'm', component: 'MultiSelect', label: '고르기', options: opts, bind: '/m' },
      ],
    );
    const apples = screen.getAllByRole('checkbox', { name: '사과' });
    await userEvent.click(apples[0]!);
    await userEvent.click(screen.getAllByRole('checkbox', { name: '배' })[0]!);
    await userEvent.click(apples[0]!);
    expect(model(store, '/c')).toEqual(['pear']);
    await userEvent.click(apples[1]!);
    await userEvent.click(screen.getAllByRole('checkbox', { name: '배' })[1]!);
    expect(model(store, '/m')).toEqual(['apple', 'pear']);
  });

  it('Slider binds a number', () => {
    const { store } = renderComponent({ component: 'Slider', label: '정도', bind: '/v', min: 0, max: 10, step: 1 });
    fireEvent.change(screen.getByLabelText('정도'), { target: { value: '7' } });
    expect(model(store, '/v')).toBe(7);
  });

  it('DateInput and TimeInput bind strings', () => {
    const { store } = renderComponent(
      { component: 'Column', children: ['d', 't'] },
      [
        { id: 'd', component: 'DateInput', label: '날짜', bind: '/d' },
        { id: 't', component: 'TimeInput', label: '시간', bind: '/t' },
      ],
    );
    fireEvent.change(screen.getByLabelText('날짜'), { target: { value: '2026-12-25' } });
    fireEvent.change(screen.getByLabelText('시간'), { target: { value: '09:30' } });
    expect(model(store, '/d')).toBe('2026-12-25');
    expect(model(store, '/t')).toBe('09:30');
  });

  it('DateTimeInput stores an ISO instant and shows local time', () => {
    const { store } = renderComponent({ component: 'DateTimeInput', label: '일시', bind: '/dt' });
    fireEvent.change(screen.getByLabelText('일시'), { target: { value: '2026-12-25T09:30' } });
    const stored = model(store, '/dt') as string;
    expect(stored).toBe(new Date('2026-12-25T09:30').toISOString());
    expect(screen.getByLabelText('일시')).toHaveValue('2026-12-25T09:30');
    expect(isoToLocalInput(stored)).toBe('2026-12-25T09:30');
    expect(localInputToIso('')).toBeUndefined();
    expect(isoToLocalInput('nonsense')).toBe('');
  });

  it('DateRangeInput stores start/end and keeps them ordered via min/max', () => {
    const { store } = renderComponent({ component: 'DateRangeInput', label: '기간', bind: '/r' });
    fireEvent.change(screen.getByLabelText('시작'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('종료'), { target: { value: '2026-12-05' } });
    expect(model(store, '/r')).toEqual({ start: '2026-12-01', end: '2026-12-05' });
    expect(screen.getByLabelText('종료')).toHaveAttribute('min', '2026-12-01');
    expect(screen.getByLabelText('시작')).toHaveAttribute('max', '2026-12-05');
  });

  it('FileInput stores file metadata and hands the File objects to onFiles', async () => {
    const onFiles = vi.fn();
    const { store } = renderComponent({ component: 'FileInput', label: '첨부', bind: '/files' }, [], undefined, { onFiles });
    const file = new File(['hello'], 'a.txt', { type: 'text/plain' });
    await userEvent.upload(screen.getByLabelText('첨부'), file);
    expect(model(store, '/files')).toEqual([{ name: 'a.txt', size: 5, type: 'text/plain' }]);
    expect(onFiles).toHaveBeenCalledWith(SID, '/files', [file]);
    expect(screen.getByText(/a\.txt/)).toBeInTheDocument();
  });
});

describe('Form', () => {
  const form = [
    { id: 'root', component: 'Form', children: ['name'], submit: 'go' },
    { id: 'name', component: 'TextInput', label: '이름', bind: '/f/name', required: true },
    { id: 'go', component: 'Button', label: '제출', variant: 'primary', action: agentAction('agent.send', { who: { path: '/f/name' } }) },
  ];

  it('submits with the data model and fires the submit button action once', async () => {
    const store = makeStore(form as never);
    const { onAction } = renderSurface(store);
    await userEvent.type(screen.getByLabelText(/이름/), '타리');
    await userEvent.click(screen.getByRole('button', { name: '제출' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    const [action, event] = onAction.mock.calls[0]!;
    expect(action.event.name).toBe('agent.send');
    expect(event.context).toEqual({ who: '타리' });
    expect(event.agentPayload?.context).toMatchObject({ who: '타리', dataModel: { f: { name: '타리' } } });
  });

  it('submits on Enter inside a field', async () => {
    const store = makeStore(form as never);
    const { onAction } = renderSurface(store);
    await userEvent.type(screen.getByLabelText(/이름/), '타리{Enter}');
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it('does not fire while a required field is empty (native validation)', async () => {
    const store = makeStore(form as never);
    const { onAction } = renderSurface(store);
    await userEvent.click(screen.getByRole('button', { name: '제출' }));
    expect(onAction).not.toHaveBeenCalled();
  });

  it('renders the submit button once even if it is also listed in children', () => {
    const store = makeStore([{ ...form[0]!, children: ['name', 'go'] }, form[1]!, form[2]!] as never);
    renderSurface(store);
    expect(screen.getAllByRole('button', { name: '제출' })).toHaveLength(1);
  });
});
