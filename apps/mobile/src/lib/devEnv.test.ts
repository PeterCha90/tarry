// eslint-disable-next-line @typescript-eslint/no-require-imports
const devEnv: unknown = require('../../scripts/dev-env-lib.cjs');

const { lanIp, resolveHost, parseStatusEnv, buildEnvFile } = devEnv as {
  lanIp: (i: Record<string, { family: string; internal: boolean; address: string }[]>) => string | null;
  resolveHost: (choice: string | undefined, i?: Record<string, { family: string; internal: boolean; address: string }[]>) => string;
  parseStatusEnv: (t: string) => Record<string, string>;
  buildEnvFile: (o: { apiUrl: string; anonKey: string; relayUrl: string; host: string }) => string;
};

const ifaces = {
  lo0: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }],
  utun3: [{ family: 'IPv4', internal: false, address: '100.64.0.9' }],
  en0: [
    { family: 'IPv6', internal: false, address: 'fe80::1' },
    { family: 'IPv4', internal: false, address: '192.168.0.12' },
  ],
};

describe('dev-env script', () => {
  it('prefers the Wi-Fi/ethernet interface for the LAN ip', () => {
    expect(lanIp(ifaces)).toBe('192.168.0.12');
    expect(resolveHost(undefined, ifaces)).toBe('192.168.0.12');
    expect(lanIp({ lo0: ifaces.lo0 })).toBeNull();
  });

  it('maps the simulator / emulator targets', () => {
    expect(resolveHost('ios')).toBe('127.0.0.1');
    expect(resolveHost('android')).toBe('10.0.2.2');
    expect(resolveHost('10.1.2.3')).toBe('10.1.2.3');
  });

  it('parses `supabase status -o env` and rewrites the host in the API url', () => {
    const status = parseStatusEnv('API_URL="http://127.0.0.1:54321"\nANON_KEY="abc.def.ghi"\nFOO=bar\n');
    expect(status).toEqual({ API_URL: 'http://127.0.0.1:54321', ANON_KEY: 'abc.def.ghi', FOO: 'bar' });
    const file = buildEnvFile({ apiUrl: status.API_URL as string, anonKey: 'abc.def.ghi', relayUrl: 'http://192.168.0.12:8787', host: '192.168.0.12' });
    expect(file).toContain('EXPO_PUBLIC_SUPABASE_URL=http://192.168.0.12:54321\n');
    expect(file).toContain('EXPO_PUBLIC_SUPABASE_ANON_KEY=abc.def.ghi\n');
    expect(file).toContain('EXPO_PUBLIC_RELAY_URL=http://192.168.0.12:8787\n');
    expect(file).not.toContain('SERVICE');
  });
});
