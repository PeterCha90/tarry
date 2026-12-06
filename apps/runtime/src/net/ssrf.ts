import { lookup as dnsLookup } from 'node:dns';
import { promises as dnsPromises } from 'node:dns';
import { isIPv4, isIPv6 } from 'node:net';

export class BlockedUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockedUrlError';
  }
}

function v4ToInt(ip: string): number {
  const p = ip.split('.').map(Number) as [number, number, number, number];
  return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0;
}

/** [base, prefixLength] */
const V4_BLOCKED: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8],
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

export function isPrivateIPv4(ip: string): boolean {
  const n = v4ToInt(ip);
  return V4_BLOCKED.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return ((n & mask) >>> 0) === ((v4ToInt(base) & mask) >>> 0);
  });
}

/** Expand an IPv6 literal to 8 16-bit groups. Returns null when malformed. */
export function parseIPv6(input: string): number[] | null {
  let ip = input.split('%')[0] ?? ''; // zone id
  let tail: number[] = [];
  const dotted = ip.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const v4 = dotted[1] as string;
    if (!isIPv4(v4)) return null;
    const n = v4ToInt(v4);
    tail = [n >>> 16, n & 0xffff];
    ip = ip.slice(0, ip.length - v4.length) + '0:0';
  }
  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const toGroups = (s: string) => (s === '' ? [] : s.split(':').map((g) => parseInt(g, 16)));
  const head = toGroups(halves[0] ?? '');
  const rest = halves.length === 2 ? toGroups(halves[1] ?? '') : [];
  let groups: number[];
  if (halves.length === 2) {
    const fill = 8 - head.length - rest.length;
    if (fill < 0) return null;
    groups = [...head, ...Array<number>(fill).fill(0), ...rest];
  } else {
    groups = head;
  }
  if (groups.length !== 8 || groups.some((g) => Number.isNaN(g) || g < 0 || g > 0xffff)) return null;
  if (tail.length) groups.splice(6, 2, ...tail);
  return groups;
}

export function isPrivateIPv6(ip: string): boolean {
  const g = parseIPv6(ip);
  if (!g) return true; // unparseable -> refuse
  const [a, b, c, d, e, f, g6, g7] = g as [number, number, number, number, number, number, number, number];
  const embeddedV4 = () => `${g6 >> 8}.${g6 & 255}.${g7 >> 8}.${g7 & 255}`;
  if (g.every((x) => x === 0)) return true; // ::
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0 && g6 === 0 && g7 === 1) return true; // ::1
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0xffff) return isPrivateIPv4(embeddedV4()); // ::ffff:v4
  if (a === 0 && b === 0 && c === 0 && d === 0 && e === 0 && f === 0) return isPrivateIPv4(embeddedV4()); // ::v4 (deprecated)
  if (a === 0x64 && b === 0xff9b) return isPrivateIPv4(embeddedV4()); // NAT64
  if (a === 0x2002) return isPrivateIPv4(`${b >> 8}.${b & 255}.${c >> 8}.${c & 255}`); // 6to4
  if ((a & 0xffc0) === 0xfe80) return true; // link-local
  if ((a & 0xfe00) === 0xfc00) return true; // unique local
  if ((a & 0xff00) === 0xff00) return true; // multicast
  if (a === 0x2001 && b === 0x0db8) return true; // documentation
  if (a === 0x0100 && b === 0 && c === 0 && d === 0) return true; // discard prefix
  return false;
}

export function isPrivateAddress(ip: string): boolean {
  if (isIPv4(ip)) return isPrivateIPv4(ip);
  if (isIPv6(ip)) return isPrivateIPv6(ip);
  return true;
}

export type AddressPolicy = (ip: string) => boolean; // true = allowed

export const publicOnly: AddressPolicy = (ip) => !isPrivateAddress(ip);

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home.arpa', '.localdomain'];

/** Synchronous checks that do not need DNS. Returns the parsed URL. */
export function checkUrlSyntax(raw: string, policy: AddressPolicy = publicOnly): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new BlockedUrlError('올바른 URL이 아니에요');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new BlockedUrlError('http/https 주소만 열 수 있어요');
  if (u.username || u.password) throw new BlockedUrlError('계정 정보가 포함된 주소는 열지 않아요');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '');
  if (host === '' || host === 'localhost' || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new BlockedUrlError('내부 주소는 열 수 없어요');
  }
  if ((isIPv4(host) || isIPv6(host)) && !policy(host)) throw new BlockedUrlError('내부 주소는 열 수 없어요');
  return u;
}

/** Full pre-flight: syntax + resolve every A/AAAA record and require all of them to be public. */
export async function assertPublicUrl(
  raw: string,
  opts: { policy?: AddressPolicy; resolve?: (host: string) => Promise<string[]> } = {},
): Promise<URL> {
  const policy = opts.policy ?? publicOnly;
  const u = checkUrlSyntax(raw, policy);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (isIPv4(host) || isIPv6(host)) return u;
  const resolve =
    opts.resolve ??
    (async (h: string) => (await dnsPromises.lookup(h, { all: true, verbatim: true })).map((r) => r.address));
  let addrs: string[];
  try {
    addrs = await resolve(host);
  } catch {
    throw new BlockedUrlError('주소를 찾을 수 없어요');
  }
  if (addrs.length === 0) throw new BlockedUrlError('주소를 찾을 수 없어요');
  if (!addrs.every((a) => policy(a))) throw new BlockedUrlError('내부 주소는 열 수 없어요');
  return u;
}

type LookupCb = (err: NodeJS.ErrnoException | null, address: string | Array<{ address: string; family: number }>, family?: number) => void;

/**
 * `lookup` option for http(s).request: validates the addresses at connect time, which closes the
 * DNS-rebinding window between the pre-flight check and the actual connection.
 */
export function guardedLookup(policy: AddressPolicy = publicOnly) {
  return (hostname: string, options: { all?: boolean; family?: number }, cb: LookupCb): void => {
    dnsLookup(hostname, { ...options, all: true, verbatim: true }, (err, addresses) => {
      if (err) return cb(err, '' as never);
      const list = addresses as unknown as Array<{ address: string; family: number }>;
      const ok = list.filter((a) => policy(a.address));
      if (ok.length === 0 || ok.length !== list.length) {
        return cb(Object.assign(new BlockedUrlError('내부 주소는 열 수 없어요'), { code: 'EBLOCKED' }) as NodeJS.ErrnoException, '' as never);
      }
      if (options.all) return cb(null, ok);
      const first = ok[0] as { address: string; family: number };
      cb(null, first.address, first.family);
    });
  };
}
