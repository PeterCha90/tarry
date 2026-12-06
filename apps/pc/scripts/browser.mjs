// Launch Playwright Chromium, falling back to any cached browser in ~/Library/Caches/ms-playwright
// when the exact build Playwright expects is not installed (offline machines).
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

function cachedExecutable() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const base = join(homedir(), 'Library', 'Caches', 'ms-playwright');
  if (!existsSync(base)) return undefined;
  const dirs = readdirSync(base).sort().reverse();
  for (const d of dirs) {
    if (d.startsWith('chromium_headless_shell-')) {
      const p = join(base, d, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell');
      if (existsSync(p)) return p;
    }
  }
  return undefined;
}

export async function launch() {
  try {
    return await chromium.launch();
  } catch {
    return chromium.launch({ executablePath: cachedExecutable() });
  }
}
