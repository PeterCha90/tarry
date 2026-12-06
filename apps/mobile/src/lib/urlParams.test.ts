import { parseUrlParams } from './urlParams';

describe('parseUrlParams', () => {
  it('reads query and fragment parameters', () => {
    expect(parseUrlParams('tarry://auth/callback#access_token=a.b.c&refresh_token=r&type=signup')).toEqual({
      access_token: 'a.b.c',
      refresh_token: 'r',
      type: 'signup',
    });
    expect(parseUrlParams('tarry://google-callback?status=success&email=me%40gmail.com')).toEqual({ status: 'success', email: 'me@gmail.com' });
    expect(parseUrlParams('tarry://auth/callback?error=access_denied&error_description=User+denied')).toEqual({
      error: 'access_denied',
      error_description: 'User denied',
    });
  });

  it('copes with empty and malformed input', () => {
    expect(parseUrlParams('tarry://auth/callback')).toEqual({});
    expect(parseUrlParams('tarry://x?a&b=%E0%A4%A')).toEqual({ a: '', b: '%E0%A4%A' });
  });
});
