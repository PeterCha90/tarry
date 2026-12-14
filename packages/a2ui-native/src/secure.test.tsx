import { act, fireEvent, screen } from '@testing-library/react-native';
import { SURFACE, renderSurface, root } from './test-utils/harness.js';

const METHODS = [
  { id: 'kakao', label: '카카오톡' },
  { id: 'naver', label: '네이버' },
  { id: 'pass', label: 'PASS' },
];
const identity = (over: Record<string, unknown> = {}) =>
  root('IdentityRequest', { title: '정부24 본인 확인', site: 'gov24', document: '주민등록등본', methods: METHODS, recommended: 'naver', fields: ['name', 'birthdate', 'phone', 'carrier'], ...over });

const fill = async () => {
  await fireEvent.changeText(screen.getByLabelText('이름'), '홍길동');
  await fireEvent.changeText(screen.getByLabelText('생년월일'), '19900131');
  await fireEvent.changeText(screen.getByLabelText('휴대폰 번호'), '01012345678');
  await fireEvent.press(screen.getByLabelText('KT'));
};

describe('IdentityRequest (phone)', () => {
  it('lists the recommended method first, preselected and tagged', async () => {
    await renderSurface(identity(), { sealSecret: async () => 'x' });
    const radios = screen.getAllByRole('radio').filter((r) => METHODS.some((m) => m.label === r.props.accessibilityLabel));
    expect(radios.map((r) => r.props.accessibilityLabel)).toEqual(['네이버', '카카오톡', 'PASS']);
    expect(radios[0]!.props.accessibilityState.checked).toBe(true);
    expect(screen.getByText('최근 사용')).toBeTruthy();
  });

  it('ignores an unknown recommended id and preselects nothing', async () => {
    await renderSurface(identity({ recommended: 'nope' }), { sealSecret: async () => 'x' });
    expect(screen.queryByText('최근 사용')).toBeNull();
    for (const m of METHODS) expect(screen.getByLabelText(m.label).props.accessibilityState.checked).toBe(false);
  });

  it('without a recommendation, send stays off until the user picks a method', async () => {
    const sealSecret = jest.fn(async () => 'S');
    const h = await renderSurface(identity({ recommended: undefined }), { sealSecret });
    for (const m of METHODS) expect(screen.getByLabelText(m.label).props.accessibilityState.checked).toBe(false);
    await fill();
    expect(screen.getByLabelText('보내기').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByLabelText('보내기'));
    await act(async () => {});
    expect(sealSecret).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('PASS'));
    expect(screen.getByLabelText('보내기').props.accessibilityState.disabled).toBe(false);
    await fireEvent.press(screen.getByLabelText('보내기'));
    await act(async () => {});
    expect(sealSecret).toHaveBeenCalledWith(expect.objectContaining({ method: 'pass' }));
    expect(h.calls).toHaveLength(1);
  });

  it('draws the fields in order with the right keyboards', async () => {
    await renderSurface(identity(), { sealSecret: async () => 'x' });
    expect(screen.getByLabelText('휴대폰 번호').props.keyboardType).toBe('phone-pad');
    expect(screen.getByLabelText('휴대폰 번호').props.textContentType).toBe('telephoneNumber');
    expect(screen.getByLabelText('이름').props.textContentType).toBe('name');
    expect(screen.getByLabelText('생년월일').props.keyboardType).toBe('number-pad');
    for (const c of ['SKT', 'KT', 'LG U+', '알뜰폰 SKT', '알뜰폰 KT', '알뜰폰 LG U+']) expect(screen.getByLabelText(c)).toBeTruthy();
    expect(screen.getByText('서류를 떼는 데만 쓰고 태리는 보관하지 않아요.')).toBeTruthy();
  });

  it('keeps send disabled until birthdate is 8 valid digits', async () => {
    const sealSecret = jest.fn(async () => 'x');
    await renderSurface(identity(), { sealSecret });
    await fill();
    await fireEvent.changeText(screen.getByLabelText('생년월일'), '19901331');
    expect(screen.getByLabelText('보내기').props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('생년월일'), '19900131');
    expect(screen.getByLabelText('보내기').props.accessibilityState.disabled).toBe(false);
  });

  it('seals the values and raises secure.submit with only the sealed string', async () => {
    const sealSecret = jest.fn(async () => 'SEALED');
    const h = await renderSurface(identity(), { sealSecret });
    await fill();
    await fireEvent.press(screen.getByLabelText('보내기'));
    await act(async () => {});
    expect(sealSecret).toHaveBeenCalledTimes(1);
    expect(sealSecret).toHaveBeenCalledWith({ method: 'naver', values: { name: '홍길동', birthdate: '19900131', phone: '01012345678', carrier: 'KT' } });
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0]!.action).toEqual({ event: { name: 'secure.submit', context: { sealed: 'SEALED' } } });
    const leaked = JSON.stringify({ calls: h.calls, dm: h.store.dataModel(SURFACE) });
    for (const v of ['홍길동', '19900131', '01012345678']) expect(leaked).not.toContain(v);
    expect(screen.getByText('보냈어요')).toBeTruthy();
    expect(screen.queryByLabelText('이름')).toBeNull();
  });

  it('seals once when send is pressed twice in one act (only the ref guard can stop it)', async () => {
    let release: (v: string) => void = () => {};
    const sealSecret = jest.fn(() => new Promise<string>((r) => (release = r)));
    const h = await renderSurface(identity(), { sealSecret });
    await fill();
    const send = screen.getByLabelText('보내기');
    await act(async () => {
      fireEvent.press(send);
      fireEvent.press(send);
    });
    await act(async () => release('S'));
    expect(sealSecret).toHaveBeenCalledTimes(1);
    expect(h.calls).toHaveLength(1);
  });

  it('seals the cleaned values (digits only birthdate and phone)', async () => {
    const sealSecret = jest.fn(async () => 'S');
    await renderSurface(identity({ fields: ['birthdate', 'phone'] }), { sealSecret });
    await fireEvent.changeText(screen.getByLabelText('생년월일'), '1990-01-31');
    await fireEvent.changeText(screen.getByLabelText('휴대폰 번호'), '010-1234-5678');
    await fireEvent.press(screen.getByLabelText('보내기'));
    await act(async () => {});
    expect(sealSecret).toHaveBeenCalledWith({ method: 'naver', values: { birthdate: '19900131', phone: '01012345678' } });
  });

  it('refuses a name over 40 chars and a phone that is not 01 + 9 digits', async () => {
    await renderSurface(identity({ fields: ['name', 'phone'] }), { sealSecret: async () => 'x' });
    await fireEvent.changeText(screen.getByLabelText('이름'), 'a'.repeat(41));
    await fireEvent.changeText(screen.getByLabelText('휴대폰 번호'), '0101234567');
    expect(screen.getByLabelText('보내기').props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(screen.getByLabelText('이름'), '홍길동');
    await fireEvent.changeText(screen.getByLabelText('휴대폰 번호'), '01012345678');
    expect(screen.getByLabelText('보내기').props.accessibilityState.disabled).toBe(false);
  });

  it('cannot send without sealSecret', async () => {
    const h = await renderSurface(identity());
    await fill();
    expect(screen.getByText('이 기기에서는 보낼 수 없어요')).toBeTruthy();
    expect(screen.getByLabelText('보내기').props.accessibilityState.disabled).toBe(true);
    expect(h.calls).toHaveLength(0);
  });

  it('keeps the values and allows a retry when the send fails', async () => {
    const sealSecret = jest.fn(async () => 'S');
    let fail = true;
    const h = await renderSurface(identity({ fields: ['name'] }), {
      sealSecret,
      handler: async () => {
        if (fail) throw new Error('offline');
      },
    });
    await fireEvent.changeText(screen.getByLabelText('이름'), '홍길동');
    await fireEvent.press(screen.getByLabelText('보내기'));
    await act(async () => {});
    expect(screen.getByText(/보내지 못했어요/)).toBeTruthy();
    fail = false;
    await fireEvent.press(screen.getByLabelText('보내기'));
    await act(async () => {});
    expect(h.calls).toHaveLength(2);
    expect(screen.getByText('보냈어요')).toBeTruthy();
  });

  it('cancel raises secure.cancel without sealing', async () => {
    const sealSecret = jest.fn(async () => 'x');
    const h = await renderSurface(identity(), { sealSecret });
    await fireEvent.changeText(screen.getByLabelText('이름'), '홍길동');
    await fireEvent.press(screen.getByLabelText('취소'));
    await act(async () => {});
    expect(sealSecret).not.toHaveBeenCalled();
    expect(h.calls.map((c) => c.action.event.name)).toEqual(['secure.cancel']);
    expect(screen.getByText('취소했어요')).toBeTruthy();
  });
});

describe('CaptchaRequest (phone)', () => {
  const comps = () => root('CaptchaRequest', { title: '보안문자', image: 'data:image/png;base64,iVBORw0KGgo=' });

  it('shows the image and seals { values: { captcha } }', async () => {
    const sealSecret = jest.fn(async () => 'CAP');
    const h = await renderSurface(comps(), { sealSecret });
    expect(screen.getByLabelText('보안문자 이미지').props.source).toEqual({ uri: 'data:image/png;base64,iVBORw0KGgo=' });
    await fireEvent.changeText(screen.getByLabelText('보안문자 입력'), 'AB12');
    await fireEvent.press(screen.getByLabelText('보내기'));
    await act(async () => {});
    expect(sealSecret).toHaveBeenCalledWith({ values: { captcha: 'AB12' } });
    expect(h.calls[0]!.action).toEqual({ event: { name: 'secure.submit', context: { sealed: 'CAP' } } });
    expect(JSON.stringify(h.calls)).not.toContain('AB12');
  });

  it('cancel raises secure.cancel', async () => {
    const h = await renderSurface(comps(), { sealSecret: async () => 'x' });
    await fireEvent.press(screen.getByLabelText('취소'));
    await act(async () => {});
    expect(h.calls.map((c) => c.action.event.name)).toEqual(['secure.cancel']);
  });
});

describe('secure cards in English', () => {
  it('uses English copy', async () => {
    await renderSurface(identity({ fields: ['name'] }), { language: 'en', sealSecret: async () => 'x' });
    expect(screen.getByText('Used only to get the document. Tarry does not keep it.')).toBeTruthy();
    expect(screen.getByLabelText('Send')).toBeTruthy();
  });
});
