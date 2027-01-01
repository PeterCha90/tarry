import { feed, feedChoice, giveTreat, localDay, onDay, play, START } from './homeRules';

test('starts hungry enough to care for, with three treats', () => {
  expect(START).toEqual({ fullness: 60, mood: 50, treats: 3, careDays: 0, fed: false, played: false, day: '' });
});

test('feeding fills the dog and checks the feed, once a day', () => {
  const fed = feed(START);
  expect(fed).toEqual({ ...START, fullness: 100, fed: true });
  expect(feed(fed)).toBe(fed);
});

test('a treat uses one treat and raises fullness and mood', () => {
  expect(giveTreat(START)).toEqual({ ...START, treats: 2, fullness: 70, mood: 65 });
});

test('a treat stops at 100, and there is none to give at 0', () => {
  expect(giveTreat({ ...START, fullness: 95, mood: 90 })).toMatchObject({ fullness: 100, mood: 100 });
  const none = { ...START, treats: 0 };
  expect(giveTreat(none)).toBe(none);
});

test('playing raises the mood up to 100 and checks the play', () => {
  const once = play(START);
  expect(once).toEqual({ ...START, mood: 90, played: true });
  expect(play(once).mood).toBe(100);
});

test('a care day is counted once, when both are done, in either order', () => {
  expect(feed(START).careDays).toBe(0);
  expect(play(play(START)).careDays).toBe(0);
  expect(play(feed(START)).careDays).toBe(1);
  expect(feed(play(START)).careDays).toBe(1);
  expect(giveTreat(feed(play(play(feed(START))))).careDays).toBe(1);
});

test('Feed spends the meal while it is due, then treats, then nothing', () => {
  expect(feedChoice(START)).toBe('meal');
  expect(feedChoice(feed(START))).toBe('treat');
  expect(feedChoice({ ...feed(START), treats: 0 })).toBeNull();
});

test('the date is the device\'s own', () => {
  expect(localDay(new Date(2027, 0, 2, 0, 1))).toBe('2027-01-02');
  expect(localDay(new Date(2027, 11, 31, 23, 59))).toBe('2027-12-31');
});

test('past midnight the checks are clear, the meal can be given again and a second care day counted', () => {
  const evening = play(feed(onDay(START, '2027-01-01')));
  expect(evening.careDays).toBe(1);
  expect(onDay(evening, '2027-01-01')).toBe(evening);
  const morning = onDay(evening, '2027-01-02');
  expect(morning).toMatchObject({ fed: false, played: false, careDays: 1, treats: evening.treats });
  expect(feedChoice(morning)).toBe('meal');
  expect(play(feed(morning)).careDays).toBe(2);
});
