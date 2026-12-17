// Every platform here has URL; this package builds without DOM or Node types.
declare const URL: new (input: string) => { protocol: string; hostname: string; username: string; password: string; toString(): string };

// letters of any script: browsers turn 한글.한국 into xn--…, the phone's URL keeps it as typed
const LABEL = /^(?!-)[\p{L}\p{M}\p{N}_-]{1,63}(?<!-)$/u;
const TOP_LEVEL = /^(?:[\p{L}\p{M}]{2,63}|xn--[a-z0-9-]{1,59})$/u;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * A web link the person typed or pasted, cleaned up, or null when it cannot be a web address.
 * `new URL()` alone is far too kind: it takes "https://asdf", and turns "https://1234" into an IP address.
 * A missing "https://" is filled in. This looks at the form only, it does not ask whether the site exists.
 */
export function parseWebLink(raw: string): string | null {
  const text = raw.trim();
  if (!text || /\s/.test(text)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  let url: InstanceType<typeof URL>;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  // "me@example.com" and "mailto:me@example.com" would otherwise pass as a site with a login name
  if (url.username || url.password) return null;
  return isWebHost(url.hostname, withScheme) ? url.toString() : null;
}

function isWebHost(host: string, typed: string): boolean {
  if (host === 'localhost' || host.startsWith('[')) return true;
  // an IP address counts only when it was typed as one
  if (IPV4.test(host)) return typed.includes(`//${host}`);
  const labels = host.replace(/\.$/, '').split('.');
  return labels.length >= 2 && labels.every((l) => LABEL.test(l)) && TOP_LEVEL.test(labels[labels.length - 1]!);
}
