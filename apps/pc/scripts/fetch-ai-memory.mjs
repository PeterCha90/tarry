#!/usr/bin/env node
// Downloads the pinned ai-memory release for the host and puts it where Tauri's `externalBin`
// expects it: src-tauri/binaries/ai-memory-<target-triple>[.exe]. The app finds it next to its
// own executable at runtime (src-tauri/src/ai_memory.rs).
//
//   node scripts/fetch-ai-memory.mjs           download when missing, a placeholder, or another version
//   TARRY_SKIP_AI_MEMORY_FETCH=1 ...           never download (offline builds keep what exists)
//
// The version is pinned because the serve flags in ai_memory.rs::build_args were verified against
// it. Bumping it means re-checking `ai-memory serve --help` and updating every checksum below
// (from the release's *.sha256 files).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = '3.7.3';
const ASSETS = {
  'aarch64-apple-darwin': ['ai-memory-macos-aarch64.tar.gz', '2457a64e896dc24cdbf18b9184a54c224aa19d0df8b6bc2d8bdca1b85416f70b'],
  'x86_64-apple-darwin': ['ai-memory-macos-x86_64.tar.gz', 'fb7848b477d6d7f715dc5b5314c7908b49e09153e356a1bd5130e7c0c7693302'],
  'aarch64-unknown-linux-gnu': ['ai-memory-linux-aarch64.tar.gz', 'cdde56e7303403cf046eed556622c7b25eff60f847a28f6e52425be2568a1a72'],
  'x86_64-unknown-linux-gnu': ['ai-memory-linux-x86_64.tar.gz', 'ced1aa349a9245bc4d58e38679d9a9a5975a164ff3d92649f7762ed0f5b2bbdf'],
  'x86_64-pc-windows-msvc': ['ai-memory-windows-x86_64.zip', '7b7db3d8da7860fe14026cd823d2dcf24606db7a8ba58df5da4cca3cc8d73131'],
};

const here = dirname(fileURLToPath(import.meta.url));
const binDir = join(here, '..', 'src-tauri', 'binaries');

function hostTriple() {
  if (process.env.TARRY_TARGET_TRIPLE) return process.env.TARRY_TARGET_TRIPLE;
  if (process.env.TAURI_ENV_TARGET_TRIPLE) return process.env.TAURI_ENV_TARGET_TRIPLE;
  const m = /host:\s*(\S+)/.exec(execFileSync('rustc', ['-vV'], { encoding: 'utf8' }));
  if (!m) throw new Error('could not determine host target triple');
  return m[1];
}

function installedVersion(file) {
  try {
    if (readFileSync(file).subarray(0, 2).toString() === '#!') return 'placeholder';
    return execFileSync(file, ['--version'], { encoding: 'utf8', timeout: 10_000 }).trim();
  } catch {
    return null;
  }
}

const triple = hostTriple();
const win = triple.includes('windows');
const target = join(binDir, `ai-memory-${triple}${win ? '.exe' : ''}`);
const asset = ASSETS[triple];
mkdirSync(binDir, { recursive: true });

const have = existsSync(target) ? installedVersion(target) : null;
if (have === `ai-memory ${VERSION}`) {
  console.log(`[fetch-ai-memory] ${target} is ${have}`);
  process.exit(0);
}
if (process.env.TARRY_SKIP_AI_MEMORY_FETCH === '1' || !asset) {
  console.warn(`[fetch-ai-memory] ${asset ? 'skipped' : `no release for ${triple}`}; keeping ${have ?? 'nothing'}`);
  process.exit(0);
}

const url = `https://github.com/akitaonrails/ai-memory/releases/download/v${VERSION}/${asset[0]}`;
console.log(`[fetch-ai-memory] downloading ${url}`);
const res = await fetch(url);
if (!res.ok) throw new Error(`download failed: ${res.status} ${url}`);
const bytes = Buffer.from(await res.arrayBuffer());
const sha = createHash('sha256').update(bytes).digest('hex');
if (sha !== asset[1]) throw new Error(`checksum mismatch for ${asset[0]}: ${sha}`);

const work = mkdtempSync(join(tmpdir(), 'tarry-ai-memory-'));
try {
  const archive = join(work, asset[0]);
  writeFileSync(archive, bytes);
  // bsdtar (macOS, Windows 10+) reads both .tar.gz and .zip
  execFileSync('tar', ['-xf', archive, '-C', work]);
  const extracted = join(work, win ? 'ai-memory.exe' : 'ai-memory');
  if (!existsSync(extracted)) throw new Error(`ai-memory binary not found in ${asset[0]}`);
  copyFileSync(extracted, target);
  chmodSync(target, 0o755);
} finally {
  rmSync(work, { recursive: true, force: true });
}
console.log(`[fetch-ai-memory] ${target} <- ${installedVersion(target) ?? 'ai-memory ' + VERSION}`);
