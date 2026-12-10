import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    tmpRoot: string;
  }
}

// One temp root per run; each test file gets a folder inside it (tmp-sandbox.ts).
// Teardown removes the root even when a file failed to load and skipped its hooks.
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export default function setup(project: TestProject): () => void {
  const sys = tmpdir();
  // A run killed mid-way (Ctrl-C, crash) skips teardown; clear roots whose process is gone.
  for (const name of readdirSync(sys)) {
    const m = /^tarry-vitest-(\d+)-/.exec(name);
    if (m && !alive(Number(m[1]))) rmSync(join(sys, name), { recursive: true, force: true });
  }
  const root = mkdtempSync(join(sys, `tarry-vitest-${process.pid}-`));
  project.provide('tmpRoot', root);
  return () => rmSync(root, { recursive: true, force: true, maxRetries: 3 });
}
