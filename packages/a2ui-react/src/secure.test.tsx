import { screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { makeRawStore, renderComponent, renderSurface } from './test/helpers.js';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const identity = {
  component: 'IdentityRequest',
  title: '본인 확인',
  site: 'gov24',
  document: '주민등록등본',
  methods: [
    { id: 'kakao', label: '카카오톡' },
    { id: 'naver', label: '네이버' },
    { id: 'pass', label: '패스' },
  ],
  recommended: 'naver',
  fields: ['name', 'birthdate', 'phone', 'carrier'],
};

const seal = () => vi.fn(async (v: unknown) => `sealed:${JSON.stringify(v)}`);

async function fillAll(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('이름'), '홍길동');
  await user.type(screen.getByLabelText(/생년월일/), '19900101');
  await user.type(screen.getByLabelText('휴대폰 번호'), '01012345678');
  await user.selectOptions(screen.getByLabelText('통신사'), 'KT');
}

describe('IdentityRequest', () => {
  it('lists the recommended method first, tagged and preselected', () => {
    renderComponent(identity, [], undefined, { sealSecret: seal() });
    const radios = screen.getAllByRole('radio') as HTMLInputElement[];
    expect(radios.map((r) => r.value)).toEqual(['naver', 'kakao', 'pass']);
    expect(radios[0]!.checked).toBe(true);
    expect(screen.getByText('최근 사용')).toBeTruthy();
    expect(screen.getByText('서류를 떼는 데만 쓰고 태리는 보관하지 않아요.')).toBeTruthy();
  });

  it('ignores an unknown recommended id and selects the first method', () => {
    renderComponent({ ...identity, recommended: 'nope' }, [], undefined, { sealSecret: seal() });
    const radios = screen.getAllByRole('radio') as HTMLInputElement[];
    expect(radios.map((r) => r.value)).toEqual(['kakao', 'naver', 'pass']);
    expect(radios[0]!.checked).toBe(true);
    expect(screen.queryByText('최근 사용')).toBeNull();
  });

  it('draws the fields in order with the right input kinds', () => {
    renderComponent(identity, [], undefined, { sealSecret: seal() });
    const els = ['이름', '생년월일 (YYYYMMDD)', '휴대폰 번호', '통신사'].map((l) => screen.getByLabelText(l));
    for (let i = 1; i < els.length; i++) {
      expect(els[i - 1]!.compareDocumentPosition(els[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(screen.getByLabelText('휴대폰 번호').getAttribute('inputmode')).toBe('tel');
    expect(screen.getByLabelText(/생년월일/).getAttribute('inputmode')).toBe('numeric');
    const options = Array.from(screen.getByLabelText('통신사').querySelectorAll('option')).map((o) => o.textContent);
    expect(options).toEqual(expect.arrayContaining(['SKT', 'KT', 'LG U+', '알뜰폰 SKT', '알뜰폰 KT', '알뜰폰 LG U+']));
  });

  it('keeps send disabled for a 10-digit phone number', async () => {
    const user = userEvent.setup();
    renderComponent(identity, [], undefined, { sealSecret: seal() });
    await fillAll(user);
    await user.clear(screen.getByLabelText('휴대폰 번호'));
    await user.type(screen.getByLabelText('휴대폰 번호'), '0101234567');
    expect(screen.getByRole('button', { name: '보내기' }).getAttribute('aria-disabled')).toBe('true');
  });

  it('only draws the requested fields', () => {
    renderComponent({ ...identity, fields: ['phone'] }, [], undefined, { sealSecret: seal() });
    expect(screen.queryByLabelText('이름')).toBeNull();
    expect(screen.getByLabelText('휴대폰 번호')).toBeTruthy();
  });

  it('rejects a birthdate that is not 8 digits', async () => {
    const user = userEvent.setup();
    renderComponent(identity, [], undefined, { sealSecret: seal() });
    await fillAll(user);
    await user.clear(screen.getByLabelText(/생년월일/));
    await user.type(screen.getByLabelText(/생년월일/), '1990');
    expect(screen.getByRole('button', { name: '보내기' }).getAttribute('aria-disabled') === 'true').toBe(true);
    await user.type(screen.getByLabelText(/생년월일/), '0101');
    expect(screen.getByRole('button', { name: '보내기' }).getAttribute('aria-disabled') === 'true').toBe(false);
  });

  it('seals the values and raises only the sealed string', async () => {
    const user = userEvent.setup();
    const sealSecret = seal();
    const { onAction } = renderComponent(identity, [], undefined, { sealSecret });
    await fillAll(user);
    await user.click(screen.getByRole('button', { name: '보내기' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
    const expected = { method: 'naver', values: { name: '홍길동', birthdate: '19900101', phone: '01012345678', carrier: 'KT' } };
    expect(sealSecret).toHaveBeenCalledTimes(1);
    expect(sealSecret).toHaveBeenCalledWith(expected);
    const [action, event] = onAction.mock.calls[0]!;
    expect(action.event.name).toBe('secure.submit');
    expect(action.event.context).toEqual({ sealed: `sealed:${JSON.stringify(expected)}` });
    expect(event.context).toEqual({ sealed: `sealed:${JSON.stringify(expected)}` });
    // the fields are gone after sending
    expect(screen.queryByLabelText('이름')).toBeNull();
    expect(screen.getByText('보냈어요')).toBeTruthy();
  });

  it('seals once on a double click', async () => {
    const user = userEvent.setup();
    let release!: (v: string) => void;
    const sealSecret = vi.fn(() => new Promise<string>((r) => (release = r)));
    const { onAction } = renderComponent(identity, [], undefined, { sealSecret });
    await fillAll(user);
    await user.dblClick(screen.getByRole('button', { name: '보내기' }));
    release('S');
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
    expect(sealSecret).toHaveBeenCalledTimes(1);
  });

  it('can send again after a sealing failure', async () => {
    const user = userEvent.setup();
    const sealSecret = vi.fn().mockRejectedValueOnce(new Error('no key')).mockResolvedValueOnce('S');
    const { onAction } = renderComponent(identity, [], undefined, { sealSecret });
    await fillAll(user);
    await user.click(screen.getByRole('button', { name: '보내기' }));
    expect(await screen.findByText('보내지 못했어요. 다시 시도해 주세요.')).toBeTruthy();
    expect(onAction).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '보내기' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
  });

  it('cannot send without sealSecret', () => {
    renderComponent(identity);
    expect(screen.getByRole('button', { name: '보내기' }).getAttribute('aria-disabled') === 'true').toBe(true);
    expect(screen.getByText('이 기기에서는 보낼 수 없어요')).toBeTruthy();
  });

  it('cancel raises secure.cancel without context', async () => {
    const user = userEvent.setup();
    const { onAction } = renderComponent(identity, [], undefined, { sealSecret: seal() });
    await user.click(screen.getByRole('button', { name: '취소' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0]![0].event.name).toBe('secure.cancel');
    expect(onAction.mock.calls[0]![1].context).toEqual({});
  });

  it('does not put typed values into the data model', async () => {
    const user = userEvent.setup();
    const { store } = renderComponent(identity, [], undefined, { sealSecret: seal() });
    await fillAll(user);
    expect(JSON.stringify(store.getSnapshot())).not.toContain('홍길동');
  });
});

describe('CaptchaRequest', () => {
  const captcha = { component: 'CaptchaRequest', title: '보안문자', image: PNG };

  it('shows the image and seals { values: { captcha } }', async () => {
    const user = userEvent.setup();
    const sealSecret = seal();
    const { onAction } = renderComponent(captcha, [], undefined, { sealSecret });
    expect(screen.getByRole('img').getAttribute('src')).toBe(PNG);
    await user.type(screen.getByLabelText('보안문자 입력'), 'ab12');
    await user.click(screen.getByRole('button', { name: '보내기' }));
    await waitFor(() => expect(onAction).toHaveBeenCalledTimes(1));
    expect(sealSecret).toHaveBeenCalledWith({ values: { captcha: 'ab12' } });
    expect(onAction.mock.calls[0]![0].event.context).toEqual({ sealed: 'sealed:{"values":{"captcha":"ab12"}}' });
    expect(screen.getByText('보냈어요')).toBeTruthy();
  });

  it('draws no image and disables the input for a non-PNG-data-URL image', () => {
    // the schema rejects this, so bypass validation to exercise the renderer's own guard
    renderSurface(makeRawStore([{ id: 'root', ...captcha, image: 'https://example.com/c.png' }]), { sealSecret: seal() });
    expect(screen.queryByRole('img')).toBeNull();
    expect((screen.getByLabelText('보안문자 입력') as HTMLInputElement).disabled).toBe(true);
  });

  it('cancel raises secure.cancel', async () => {
    const user = userEvent.setup();
    const { onAction } = renderComponent(captcha, [], undefined, { sealSecret: seal() });
    await user.click(screen.getByRole('button', { name: '취소' }));
    expect(onAction.mock.calls[0]![0].event.name).toBe('secure.cancel');
  });
});
