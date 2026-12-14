import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, isAbsolute, join } from 'node:path';

export type BrowserKind = 'ego' | 'aside';

interface Opts {
  pathEnv?: string;
  home?: string;
  exists?: (p: string) => Promise<boolean>;
}

const defaultExists = (p: string): Promise<boolean> =>
  access(p, constants.X_OK).then(
    () => true,
    () => false,
  );

const BIN_NAME: Record<BrowserKind, string> = { ego: 'ego-browser', aside: 'aside' };

/** Absolute path of the browser's CLI, looking on PATH and then ~/.local/bin. */
export async function browserBinary(
  kind: BrowserKind,
  o: Opts = {},
): Promise<string | null> {
  const exists = o.exists ?? defaultExists;
  const pathEnv = o.pathEnv ?? process.env.PATH ?? '';
  const home = o.home ?? homedir();
  const dirs = [...pathEnv.split(delimiter).filter((d) => d && isAbsolute(d)), join(home, '.local', 'bin')];
  for (const dir of dirs) {
    const p = join(dir, BIN_NAME[kind]);
    if (await exists(p)) return p;
  }
  return null;
}

/**
 * ego lite wins over Aside when it is usable: the ego-browser skill is on and the run may write
 * (the engine is only allowed to run ego-browser then). Otherwise Aside, when installed.
 */
export async function detectBrowser(
  o: { egoUsable: boolean } & Opts,
): Promise<BrowserKind | null> {
  if (o.egoUsable) return 'ego';
  return (await browserBinary('aside', o)) ? 'aside' : null;
}
