import { describe, expect, it } from 'vitest';
import { parseWebLink } from './links.js';

describe('parseWebLink', () => {
  it.each([
    ['https://example.com/a?b=1#c', 'https://example.com/a?b=1#c'],
    ['  example.com/post ', 'https://example.com/post'],
    ['http://sub.example.co.kr:8080/', 'http://sub.example.co.kr:8080/'],
    ['example.com:3000/x', 'https://example.com:3000/x'],
    ['한글.한국', 'https://xn--bj0bj06e.xn--3e0b707e/'],
    ['https://ko.wikipedia.org/wiki/골든두들', 'https://ko.wikipedia.org/wiki/%EA%B3%A8%EB%93%A0%EB%91%90%EB%93%A4'],
    ['http://localhost:5173', 'http://localhost:5173/'],
    ['http://192.168.0.10/admin', 'http://192.168.0.10/admin'],
  ])('takes %s', (raw, out) => expect(parseWebLink(raw)).toBe(out));

  it.each(['', '   ', 'asdf', 'https://asdf', '1234', 'https://1234', '1.5', '나중에 볼 것', '안녕', 'hello world.com', 'https://', 'http://.com', 'a..com', '-a.com', 'example.c', 'me@example.com', 'mailto:me@example.com', 'javascript:alert(1)', 'ftp://example.com', 'file:///etc/hosts'])(
    'refuses %j',
    (raw) => expect(parseWebLink(raw)).toBeNull(),
  );
});
