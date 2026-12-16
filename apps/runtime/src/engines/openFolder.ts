import { homedir } from 'node:os';

/** Folders macOS treats as a program or a document: `open` would run them instead of showing them. */
const BUNDLE = /\.(app|workflow|prefpane|pkg|mpkg|saver|bundle|plugin)$/i;

/**
 * The exact `open <folder>` commands that show the given folders in Finder.
 *
 * `open` cannot work inside the sandbox (macOS refuses to launch anything from there), so these run outside it.
 * That is why they are whole commands and never a pattern: `open *` would also start a script or an app the
 * engine has just written, outside the sandbox.
 */
export function openFolderCommands(folders: readonly string[], home: string = homedir()): string[] {
  const out: string[] = [];
  for (const f of folders) {
    // anything a shell or a permission rule could read as more than a plain path is left out
    if (BUNDLE.test(f) || !/^\/[\p{L}\p{M}\p{N} ._/-]+$/u.test(f)) continue;
    if (!f.includes(' ')) {
      out.push(`open ${f}`);
      if (f.startsWith(`${home}/`)) out.push(`open ~${f.slice(home.length)}`);
    }
    out.push(`open "${f}"`);
  }
  return out;
}
