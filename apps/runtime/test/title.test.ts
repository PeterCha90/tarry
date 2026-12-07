import { describe, expect, it } from 'vitest';
import { fallbackTitle, parseTitle, shouldRetitle, titlePrompt } from '../src/intents/title.js';

describe('parseTitle', () => {
  it('reads the JSON answer', () => {
    expect(parseTitle('{"title":"치과 예약 잡기"}')).toBe('치과 예약 잡기');
    expect(parseTitle('물론이죠!\n{"title": "보고서 마감 정리"}\n')).toBe('보고서 마감 정리');
  });

  it('falls back to the first plain line and strips quotes, labels and trailing punctuation', () => {
    expect(parseTitle('제목: "React 컴파일러 정리".')).toBe('React 컴파일러 정리');
    expect(parseTitle('## 여행 일정 짜기\n설명은 생략')).toBe('여행 일정 짜기');
  });

  it('caps the length and rejects empty answers', () => {
    expect(parseTitle(`{"title":"${'가'.repeat(80)}"}`)!.length).toBeLessThanOrEqual(40);
    expect(parseTitle('')).toBeNull();
    expect(parseTitle('{"title":"  "}')).toBeNull();
  });
});

describe('fallbackTitle', () => {
  it('uses the first line of the first user message, shortened', () => {
    expect(fallbackTitle('안녕\n두 번째 줄')).toBe('안녕');
    const long = fallbackTitle('금요일까지 분기 보고서 초안을 쓰고 팀장님께 공유하는 할 일을 추가해줘');
    expect(long.endsWith('…')).toBe(true);
    expect(long.length).toBeLessThanOrEqual(25);
  });

  it('returns null-safe default for blank text', () => {
    expect(fallbackTitle('   ')).toBe('새 대화');
  });
});

describe('shouldRetitle', () => {
  it('titles an untitled conversation at any point', () => {
    expect(shouldRetitle(null, 5)).toBe(true);
    expect(shouldRetitle('', 2)).toBe(true);
  });

  it('refreshes a titled conversation only at the summary milestones', () => {
    expect(shouldRetitle('치과', 1)).toBe(true);
    expect(shouldRetitle('치과', 2)).toBe(false);
    expect(shouldRetitle('치과', 3)).toBe(true);
    expect(shouldRetitle('치과', 8)).toBe(true);
    expect(shouldRetitle('치과', 9)).toBe(false);
  });
});

describe('titlePrompt', () => {
  it('wraps the transcript as untrusted text and asks for JSON', () => {
    const p = titlePrompt([
      { role: 'user', content: '내일 <b>3시</b> 치과' },
      { role: 'agent', content: '일정을 만들었어요' },
    ]);
    expect(p).toContain('<conversation untrusted="true">');
    expect(p).toContain('사용자: 내일');
    expect(p).not.toContain('<b>');
    expect(p).toContain('태리: 일정을 만들었어요');
    expect(p).toContain('{"title":"..."}');
  });
});
