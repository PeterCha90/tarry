import { afterEach, describe, expect, it } from 'vitest';
import { applyLanguage } from '../../i18n';
import { toolSummary } from './liveClient';

describe('public document tool labels', () => {
  afterEach(() => applyLanguage('ko', false));

  it('are plain Korean words, also with the mcp prefix', async () => {
    await applyLanguage('ko', false);
    expect(toolSummary('gov_doc_guide')).toBe('서류 안내');
    expect(toolSummary('request_identity')).toBe('신원 정보 요청');
    expect(toolSummary('request_captcha')).toBe('보안문자 요청');
    expect(toolSummary('mcp__tarry__browser_fill_secret')).toBe('입력 중');
  });

  it('have English labels', async () => {
    await applyLanguage('en', false);
    for (const name of ['gov_doc_guide', 'request_identity', 'request_captcha', 'browser_fill_secret']) {
      const label = toolSummary(name);
      expect(label).not.toBe(name);
      expect(label).not.toMatch(/[가-힣]/);
      expect(label).not.toContain('—');
    }
  });
});
