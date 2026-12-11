import { beforeEach, describe, expect, it } from 'vitest';
import { isTypingTarget, readZoom, stepZoom, storeZoom, ZOOM_KEY, zoomAction } from './zoom';

const key = (over: Partial<KeyboardEvent>) => ({ key: '', code: '', metaKey: false, ctrlKey: false, altKey: false, ...over });

describe('zoom', () => {
  beforeEach(() => localStorage.clear());

  it('steps one size at a time and stops at both ends', () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(1, -1)).toBe(0.9);
    expect(stepZoom(2, 1)).toBe(2);
    expect(stepZoom(0.5, -1)).toBe(0.5);
    // a size that is not on the list counts as normal size
    expect(stepZoom(1.33, 1)).toBe(1.1);
  });

  it('remembers the size, and normal size leaves nothing stored', () => {
    expect(readZoom()).toBe(1);
    storeZoom(1.25);
    expect(readZoom()).toBe(1.25);
    storeZoom(1);
    expect(localStorage.getItem(ZOOM_KEY)).toBeNull();
    localStorage.setItem(ZOOM_KEY, '9');
    expect(readZoom()).toBe(1);
  });

  it('reads Cmd or Ctrl with +, = and - (and 0), and nothing without the modifier', () => {
    expect(zoomAction(key({ metaKey: true, key: '=', code: 'Equal' }))).toBe('in');
    expect(zoomAction(key({ ctrlKey: true, key: '+', code: 'Equal' }))).toBe('in');
    expect(zoomAction(key({ metaKey: true, key: '-', code: 'Minus' }))).toBe('out');
    expect(zoomAction(key({ ctrlKey: true, key: '0', code: 'Digit0' }))).toBe('reset');
    expect(zoomAction(key({ key: '+', code: 'Equal' }))).toBeNull();
    expect(zoomAction(key({ metaKey: true, key: 'a', code: 'KeyA' }))).toBeNull();
    expect(zoomAction(key({ metaKey: true, altKey: true, key: '-', code: 'Minus' }))).toBeNull();
  });

  it('a field with the caret counts as typing, a button does not', () => {
    const mk = (tag: string) => document.body.appendChild(document.createElement(tag));
    expect(isTypingTarget(mk('input'))).toBe(true);
    expect(isTypingTarget(mk('textarea'))).toBe(true);
    const div = mk('div');
    div.setAttribute('contenteditable', 'true');
    expect(isTypingTarget(div)).toBe(true);
    expect(isTypingTarget(mk('button'))).toBe(false);
    expect(isTypingTarget(document.body)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
