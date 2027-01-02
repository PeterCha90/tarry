import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { NOTICES } from './notices.js';

describe('open source notices', () => {
  it('carries the licence three.js ships with, word for word', () => {
    const three = NOTICES.find((n) => n.name === 'three.js')!;
    const root = new URL('../node_modules/three/', import.meta.url);
    expect(three.text.trim()).toBe(readFileSync(new URL('LICENSE', root), 'utf8').trim());
    expect(three.version).toBe(JSON.parse(readFileSync(new URL('package.json', root), 'utf8')).version);
    expect(three.licence).toBe('MIT');
  });
});
