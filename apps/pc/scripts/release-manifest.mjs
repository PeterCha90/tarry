#!/usr/bin/env node
// Writes $OUT/latest.json, the manifest installed apps read for updates, with this build's platform in it.
// Used by release-macos.sh and release-windows.sh; inputs come from the environment:
//   VERSION, TARGET (darwin-aarch64, darwin-x86_64, windows-x86_64), URL (the update file), SIG (its .sig file),
//   OUT (folder to write to), MANIFEST_URL (the live manifest), TARRY_RELEASE_NOTES (optional).
//
// The manifest lists every platform of this version. Another platform already published for the same version is
// kept, and so are its notes when TARRY_RELEASE_NOTES is not given; an older version's entries are dropped, since
// they point at older files.
import { readFileSync, writeFileSync } from 'node:fs';

const { VERSION, TARGET, URL, SIG, OUT, MANIFEST_URL } = process.env;
for (const [k, v] of Object.entries({ VERSION, TARGET, URL, SIG, OUT, MANIFEST_URL })) {
  if (!v) throw new Error(`release-manifest: ${k} is not set`);
}
let platforms = {};
let notes = '';
try {
  const res = await fetch(MANIFEST_URL, { cache: 'no-store' });
  if (res.ok) {
    const live = await res.json();
    if (live.version === VERSION && live.platforms && typeof live.platforms === 'object') {
      platforms = live.platforms;
      notes = typeof live.notes === 'string' ? live.notes : '';
    }
  }
} catch {
  // nothing published yet, or offline: this platform alone
}
platforms[TARGET] = { signature: readFileSync(SIG, 'utf8').trim(), url: URL };
const manifest = { version: VERSION, notes: process.env.TARRY_RELEASE_NOTES ?? notes, pub_date: new Date().toISOString(), platforms };
writeFileSync(`${OUT}/latest.json`, JSON.stringify(manifest, null, 2) + '\n');
console.log(`[release-manifest] ${OUT}/latest.json: ${VERSION}, platforms ${Object.keys(platforms).join(', ')}`);
