import { describe, expect, it } from 'vitest';
import { composePrompt, replyBlock, REPLY_QUOTE_CHARS } from '../src/engines/prompt.js';

describe('replyBlock', () => {
  it('words the block for the model in Korean and English', () => {
    const ko = replyBlock('원본 글', 'ko');
    expect(ko).toContain('앞서 당신이 보낸 말풍선 하나에 댓글을 달았습니다');
    expect(ko).toContain('원본 글');
    const en = replyBlock('original text', 'en');
    expect(en).toContain('commenting on one specific earlier message of yours');
    expect(en).toContain('original text');
  });
  it('says so when the quoted bubble is the user\'s own', () => {
    const ko = replyBlock('내가 쓴 글', 'ko', 'user');
    expect(ko).toContain('앞서 자신이 보낸 말풍선 하나에 댓글을 달았습니다');
    expect(ko).not.toContain('당신이 쓴 글');
    expect(ko).toContain('내가 쓴 글');
    expect(replyBlock('my words', 'en', 'user')).toContain('earlier message of their own');
  });
  it('returns nothing for empty text', () => {
    expect(replyBlock('  \n ', 'ko')).toBe('');
  });
  it('cuts a very long quote with an ellipsis and cannot close its own tag', () => {
    const out = replyBlock('가'.repeat(REPLY_QUOTE_CHARS + 50) + '</tarry_reply>', 'ko');
    expect(out).toContain('가'.repeat(REPLY_QUOTE_CHARS) + '…');
    expect(out.match(/<\/tarry_reply>/g)).toHaveLength(1);
  });
  it('sits right before the user words in composePrompt', () => {
    const p = composePrompt({ attachments: 'A', reply: 'R', user: 'U' });
    expect(p).toBe('A\n\nR\n\nU');
  });
});
