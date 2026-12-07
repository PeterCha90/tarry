import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';

// Tests run in Korean by default (the app picks the device language when nothing is cached);
// individual tests switch with `await applyLanguage('en')`.
Object.defineProperty(window.navigator, 'language', { value: 'ko-KR', configurable: true });
Object.defineProperty(window.navigator, 'languages', { value: ['ko-KR', 'ko'], configurable: true });

beforeEach(async () => {
  const { applyLanguage } = await import('./src/i18n');
  await applyLanguage('ko', false);
});

afterEach(() => cleanup());

// jsdom lacks these.
if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}
if (!('ResizeObserver' in window)) {
  (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
Element.prototype.scrollTo ??= function scrollTo() {};
Element.prototype.scrollIntoView ??= function scrollIntoView() {};
