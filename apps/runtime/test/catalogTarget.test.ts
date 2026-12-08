import { describe, expect, it } from 'vitest';
import { mcpTarget } from '../src/catalog/target.js';

const show = (args: string[]) => mcpTarget({ type: 'stdio', command: 'cmd', args });

describe('mcpTarget masking', () => {
  const cases: Array<[string[], string]> = [
    [['-y', 'pkg', '--api-key', 'SECRET'], 'cmd -y pkg --api-key …'],
    [['--token=SECRET'], 'cmd --token=…'],
    [['API_KEY=SECRET'], 'cmd API_KEY=…'],
    [['-H', 'Authorization: Bearer SECRET'], 'cmd -H Authorization: …'],
    [['--header', 'X-Api-Key: SECRET'], 'cmd --header X-Api-Key: …'],
    [['--header=Authorization: Bearer SECRET'], 'cmd --header=Authorization: …'],
    [['https://user:SECRET@host/path?token=SECRET'], 'cmd https://host/path'],
    [['postgresql://user:SECRET@db.local:5432/app?sslmode=require'], 'cmd postgresql://db.local:5432/app'],
    [
      ['-c', "curl -H 'Authorization: Bearer SECRET' https://user:SECRET@x/y?k=SECRET"],
      "cmd -c curl -H 'Authorization: …' https://x/y",
    ],
    [['--port=3000', '--root=/tmp/x', 'mcp-server-git==1.0', 'pkg@1.2.3'], 'cmd --port=3000 --root=/tmp/x mcp-server-git==1.0 pkg@1.2.3'],
    [['--note', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789'], 'cmd --note ghp_…'],
    [['--name=SECRET'], 'cmd --name=…'],
    [['--path', '/srv/data'], 'cmd --path /srv/data'],
    [['-c', 'echo Bearer SECRET sk-abcdefgh12345 AKIAABCDEFGH1234 xoxb-1234567890-abc'], 'cmd -c echo Bearer … sk-… AKIA… xoxb-…'],
    [['mongodb://u:SECRET@h1,h2/db'], 'cmd mongodb://h1,h2/db'],
    [['--endpoint=/x?token=SECRET'], 'cmd --endpoint=…'],
    [['--dsn=/db@SECRET'], 'cmd --dsn=…'],
    [['--opt=./a=SECRET'], 'cmd --opt=…'],
    [['api_key=SECRET'], 'cmd api_key=…'],
    [['Api-Token=SECRET'], 'cmd Api-Token=…'],
    [['password=SECRET', 'mode=fast'], 'cmd password=… mode=fast'],
  ];
  it.each(cases)('%j', (args, expected) => {
    const out = show(args);
    expect(out).toBe(expected);
    expect(out).not.toContain('SECRET');
  });
});
