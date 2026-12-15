import { latestChatId } from '@/state/app';
import { swipeTarget } from './swipe';

describe('swipeTarget', () => {
  it('a swipe to the left opens the conversation drawer, in a chat and in 보관소', () => {
    expect(swipeTarget({ translationX: -90, velocityX: 0 }, false)).toBe('conversations');
    expect(swipeTarget({ translationX: -10, velocityX: -900 }, true)).toBe('conversations');
  });

  it('a swipe to the right leaves 보관소 for the latest chat, by distance or by a flick', () => {
    expect(swipeTarget({ translationX: 90, velocityX: 0 }, true)).toBe('latest-chat');
    expect(swipeTarget({ translationX: 20, velocityX: 800 }, true)).toBe('latest-chat');
  });

  it('a swipe to the right does nothing in a normal chat, and a small move does nothing anywhere', () => {
    expect(swipeTarget({ translationX: 200, velocityX: 900 }, false)).toBeNull();
    expect(swipeTarget({ translationX: 30, velocityX: 100 }, true)).toBeNull();
    expect(swipeTarget({ translationX: -30, velocityX: -100 }, false)).toBeNull();
  });
});

describe('latestChatId', () => {
  const list = [
    { id: 'notes', kind: 'notes' },
    { id: 'new', kind: 'chat' },
    { id: 'old', kind: 'chat' },
  ];

  it('is the chat that was open last', () => {
    expect(latestChatId(list, 'old')).toBe('old');
  });

  it('falls back to the newest chat when none was open yet, or the remembered one is gone', () => {
    expect(latestChatId(list, null)).toBe('new');
    expect(latestChatId(list, 'deleted')).toBe('new');
  });

  it('is never 보관소, and null when there is no chat at all', () => {
    expect(latestChatId(list, 'notes')).toBe('new');
    expect(latestChatId([{ id: 'notes', kind: 'notes' }], null)).toBeNull();
  });
});
