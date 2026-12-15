import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, inject } from 'vitest';

// Each test file gets its own temp folder and TMPDIR points at it, so every
// mkdtemp(tmpdir()) in tests, in runtime code and in child processes they start
// lands inside it. Removed when the file ends, pass or fail; the run root is
// removed by global-sweep.ts as a backstop. Without this, runs left thousands of
// folders (some ~200 MB) in the system temp folder.
const realTmp = process.env.TMPDIR;
const sandbox = mkdtempSync(join(inject('tmpRoot') ?? tmpdir(), 'file-'));
process.env.TMPDIR = sandbox;

afterAll(() => {
  if (realTmp === undefined) delete process.env.TMPDIR;
  else process.env.TMPDIR = realTmp;
  rmSync(sandbox, { recursive: true, force: true, maxRetries: 3 });
});
