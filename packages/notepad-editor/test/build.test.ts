// Checks the build output. Run `pnpm build` first (the package `test` script does not build).
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

// Vitest runs from the package directory; `import.meta.url` is not a file URL under its loader.
const dist = pathToFileURL(resolve(process.cwd(), 'dist') + '/');

/** Reported by the test run; the page is one HTML string, mostly the minified editor. */
const MAX_HTML_KIB = 700;

describe('dist/html.js (the phone page)', () => {
  it('exists (run `pnpm build` first)', () => {
    expect(existsSync(new URL('html.js', dist))).toBe(true);
  });

  it('exports editorHtml, a complete page with the script and style inlined', async () => {
    const mod = (await import(new URL('html.js', dist).href)) as { editorHtml: string };
    const html = mod.editorHtml;
    expect(typeof html).toBe('string');
    expect(html).toMatch(/^<!doctype html>/i);
    expect(html).toContain('name="viewport"');
    expect(html).toContain('-webkit-text-size-adjust');
    expect(html).toContain('id="editor"');
    expect(html).toContain('__notepad');
    expect(html).toContain('ReactNativeWebView');
  });

  it('loads nothing from the network', async () => {
    const { editorHtml } = (await import(new URL('html.js', dist).href)) as { editorHtml: string };
    // The markup around the single inline script: any external reference would show up here.
    const markup = editorHtml.replace(/<script>[\s\S]*<\/script>/, '<script></script>');
    expect(markup).toContain('<script></script>');
    expect(markup).not.toMatch(/<script[^>]+src=/i);
    expect(markup).not.toMatch(/<link[\s>]/i);
    expect(markup).not.toMatch(/@import/i);
    expect(markup).not.toMatch(/https?:\/\//i);
    expect(markup).not.toMatch(/<(img|iframe|source|video|audio)[\s>]/i);
    // And the inline script does not inject a script or stylesheet from a URL.
    expect(editorHtml).not.toMatch(/\.src\s*=\s*['"]https?:/i);
    expect(editorHtml).not.toMatch(/@import\s+url\(\s*['"]?https?:/i);
  });

  it(`stays under ${MAX_HTML_KIB} KiB`, async () => {
    const { editorHtml } = (await import(new URL('html.js', dist).href)) as { editorHtml: string };
    const kib = Buffer.byteLength(editorHtml) / 1024;
    console.log(`[notepad-editor] editorHtml is ${kib.toFixed(0)} KiB`);
    expect(kib).toBeLessThan(MAX_HTML_KIB);
  });

  it('has a type declaration and the other entry points', () => {
    expect(readFileSync(new URL('html.d.ts', dist), 'utf8')).toContain('editorHtml: string');
    for (const f of ['index.js', 'index.d.ts', 'bridge.js', 'bridge.d.ts', 'styles.css']) {
      expect(existsSync(new URL(f, dist)), f).toBe(true);
    }
  });

  it('keeps TipTap and the DOM out of the bridge entry that React Native imports', () => {
    const bridge = readFileSync(new URL('bridge.js', dist), 'utf8');
    expect(bridge).not.toMatch(/import\s/);
    expect(bridge).not.toMatch(/\bdocument\b/);
  });
});
