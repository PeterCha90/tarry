import { afterEach } from 'vitest';
import { cleanup } from '@testing-library/react';

afterEach(() => cleanup());

// ProseMirror measures text with layout APIs that jsdom does not implement. It only needs them to
// scroll the caret into view, so empty rects are enough.
const emptyRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON() {} });
Range.prototype.getBoundingClientRect = emptyRect as never;
Range.prototype.getClientRects = (() => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] })) as never;
Element.prototype.getClientRects = Range.prototype.getClientRects as never;
document.elementFromPoint = (() => null) as never;
