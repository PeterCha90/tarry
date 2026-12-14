import { describe, expect, it } from 'vitest';
import { cleanGovField } from './components.js';

describe('cleanGovField', () => {
  it('name: trimmed, 1..40 chars', () => {
    expect(cleanGovField('name', '  홍길동 ')).toBe('홍길동');
    expect(cleanGovField('name', '   ')).toBeNull();
    expect(cleanGovField('name', 'a'.repeat(40))).toBe('a'.repeat(40));
    expect(cleanGovField('name', 'a'.repeat(41))).toBeNull();
  });
  it('birthdate: digits, real date, >= 1900, not future', () => {
    expect(cleanGovField('birthdate', '19900131')).toBe('19900131');
    expect(cleanGovField('birthdate', '1990-01-31')).toBe('19900131');
    expect(cleanGovField('birthdate', '19900230')).toBeNull();
    expect(cleanGovField('birthdate', '19901331')).toBeNull();
    expect(cleanGovField('birthdate', '18991231')).toBeNull();
    expect(cleanGovField('birthdate', '2999-01-01'.replace(/-/g, ''))).toBeNull();
    expect(cleanGovField('birthdate', '199001')).toBeNull();
    expect(cleanGovField('birthdate', '20000229')).toBe('20000229');
    expect(cleanGovField('birthdate', '19000229')).toBeNull();
  });
  it('phone: non-digits stripped, 010/011/016/017/018/019 + 8 digits (same as the runtime)', () => {
    expect(cleanGovField('phone', '010-1234-5678')).toBe('01012345678');
    for (const p of ['011', '016', '017', '018', '019']) expect(cleanGovField('phone', `${p}12345678`), p).toBe(`${p}12345678`);
    for (const p of ['012', '013', '014', '015']) expect(cleanGovField('phone', `${p}12345678`), p).toBeNull();
    expect(cleanGovField('phone', '0101234567')).toBeNull();
    expect(cleanGovField('phone', '02112345678')).toBeNull();
    expect(cleanGovField('phone', '010123456789')).toBeNull();
  });
  it('carrier: one of GOV_CARRIERS', () => {
    expect(cleanGovField('carrier', 'LG U+')).toBe('LG U+');
    expect(cleanGovField('carrier', '알뜰폰 KT')).toBe('알뜰폰 KT');
    expect(cleanGovField('carrier', 'Verizon')).toBeNull();
  });
  it('captcha: trimmed, 1..20 chars', () => {
    expect(cleanGovField('captcha', ' AB12 ')).toBe('AB12');
    expect(cleanGovField('captcha', '')).toBeNull();
    expect(cleanGovField('captcha', 'x'.repeat(21))).toBeNull();
  });
});
