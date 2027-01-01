// Which addresses the server may open for a user. Ported from apps/runtime/src/net/ssrf.ts, but stricter:
// here the "internal network" is ours, not the user's.
import { isIPv4, isIPv6 } from 'node:net';

/** Not a web address at all. */
export class InvalidUrlError extends Error {
  override name = 'InvalidUrlError';
}

/** A web address this server refuses to open. */
export class BlockedUrlError extends Error {
  override name = 'BlockedUrlError';
}

/** [base, prefixLength] */
const V4_BLOCKED: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT, incl. Alibaba metadata
  ['127.0.0.0', 8],
  ['168.63.129.16', 32], // Azure host services, inside a public range
  ['169.254.0.0', 16], // link-local incl. cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved + broadcast
];

function v4ToInt(ip: string): number {
  return ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
}

function isPublicIPv4(ip: string): boolean {
  const n = v4ToInt(ip);
  return !V4_BLOCKED.some(([base, bits]) => {
    const size = 2 ** (32 - bits);
    return Math.floor(n / size) === Math.floor(v4ToInt(base) / size);
  });
}

/**
 * Only global unicast (2000::/3) is public. That leaves out loopback, unique-local, link-local, multicast,
 * and the forms that carry an IPv4 address inside (mapped, compatible, NAT64) without listing each one.
 */
function isPublicIPv6(ip: string): boolean {
  // 2000::/3 always has a non-zero first group, so "::" can only hide the second one
  const [first, second] = ip.split(':');
  const a = parseInt(first || '0', 16);
  const b = parseInt(second || '0', 16);
  if ((a & 0xe000) !== 0x2000) return false;
  if (a === 0x2001 && b < 0x0200) return false; // IETF special use incl. Teredo
  if (a === 0x2001 && b === 0x0db8) return false; // documentation
  if (a === 0x2002) return false; // 6to4 carries an IPv4 address
  if (a === 0x3fff && b < 0x1000) return false; // documentation
  return true;
}

export function isPublicAddress(ip: string): boolean {
  if (isIPv4(ip)) return isPublicIPv4(ip);
  if (isIPv6(ip)) return isPublicIPv6(ip);
  return false;
}

/** For what the user sends, for every redirect, and for every address that is sent back. */
export const MAX_URL_LENGTH = 8192;

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa', '.localdomain'];

/** Host without IPv6 brackets or the root dot. URL has already turned decimal, octal and hex IPs into dotted form. */
export function hostOf(u: URL): string {
  return u.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
}

export function parseWebUrl(raw: string): URL {
  const u = raw.length <= MAX_URL_LENGTH && URL.canParse(raw) ? new URL(raw) : null;
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) throw new InvalidUrlError('not a web address');
  // percent-encoding makes an address longer than it was typed
  if (u.href.length > MAX_URL_LENGTH) throw new InvalidUrlError('too long');
  return u;
}

/** Checks that need no DNS. */
export function assertAllowedUrl(u: URL): void {
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new BlockedUrlError('scheme');
  if (u.username || u.password) throw new BlockedUrlError('credentials');
  // URL drops the scheme's own port, so anything left is another service
  if (u.port) throw new BlockedUrlError('port');
  const host = hostOf(u);
  if (isIPv4(host) || isIPv6(host)) {
    if (!isPublicAddress(host)) throw new BlockedUrlError('address');
    return;
  }
  // a name without a dot only means something inside a private network
  if (!host.includes('.') || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) throw new BlockedUrlError('host');
}

/** Full check. Returns the one address to connect to, so that nobody has to look the name up again. */
export async function checkedAddress(u: URL, resolve: (host: string) => Promise<string[]>): Promise<string> {
  assertAllowedUrl(u);
  const host = hostOf(u);
  if (isIPv4(host) || isIPv6(host)) return host;
  const addresses = await resolve(host);
  if (addresses.length === 0) throw new Error('no address');
  if (!addresses.every(isPublicAddress)) throw new BlockedUrlError('address');
  return addresses.find((a) => isIPv4(a)) ?? addresses[0];
}
