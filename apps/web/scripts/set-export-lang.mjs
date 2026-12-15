// The export has one root layout, so the English pages leave the build marked lang="ko".
// Search engines and screen readers read that attribute, so it is set to "en" here, after `next build`.
import { readFileSync, writeFileSync } from 'node:fs';

for (const page of ['en.html', 'en/privacy.html']) {
  const file = new URL(`../out/${page}`, import.meta.url);
  const html = readFileSync(file, 'utf8');
  const fixed = html.replace('<html lang="ko"', '<html lang="en"');
  if (fixed === html) {
    console.error(`set-export-lang: <html lang="ko"> was not found in out/${page}`);
    process.exit(1);
  }
  writeFileSync(file, fixed);
}
