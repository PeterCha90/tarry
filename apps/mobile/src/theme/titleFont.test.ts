import { i18n } from '@/i18n';
import { sans, TITLE_FONT, titleFont } from '@/theme/fonts';

// every string a ScreenHeader or the chat header shows as its title
const KEYS = [
  'settings.title', 'support.title', 'profile.title', 'devices.title', 'memory.title', 'memory.subtitle', 'conversations.title',
  'force.title', 'reminders.settingsTitle', 'todo.newTitle', 'todo.editTitle',
  'calendar.newTitle', 'calendar.editTitle', 'calendar.viewTitle', 'calendar.connectTitle', 'chat.notes', 'archive.title',
];
const LITERALS = ['Todo', 'Bookmark', 'Calendar', '태리', 'Tarry'];

describe('title font (a subset of Jua)', () => {
  it.each(['ko', 'en'])('covers every screen title in %s (if this fails, run scripts/build-title-font.py)', (lng) => {
    const t = i18n.getFixedT(lng);
    for (const key of KEYS) {
      const text = t(key as 'settings.title');
      expect(text).not.toBe(key);
      expect({ text, font: titleFont(text) }).toEqual({ text, font: TITLE_FONT });
    }
    for (const text of LITERALS) expect({ text, font: titleFont(text) }).toEqual({ text, font: TITLE_FONT });
  });

  it('draws a title it cannot cover whole in Pretendard, never half and half', () => {
    // 이 is in the subset, 봄 is not
    expect(titleFont('이')).toBe(TITLE_FONT);
    expect(titleFont('봄이')).toBe(sans.bold);
    expect(titleFont('')).toBe(TITLE_FONT);
  });
});
