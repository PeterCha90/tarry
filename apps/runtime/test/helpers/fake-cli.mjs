#!/usr/bin/env node
// Stand-in for `claude` / `codex`: records argv, stdin and selected env to $FAKE_OUT (JSON),
// then prints the fixture lines from $FAKE_FIXTURE. $FAKE_EXIT sets the exit code.
import { readFileSync, writeFileSync } from 'node:fs';

if (process.argv.includes('--version')) {
  console.log('fake-cli 9.9.9');
  process.exit(0);
}
let stdin = '';
process.stdin.setEncoding('utf8');
for await (const c of process.stdin) stdin += c;
writeFileSync(
  process.env.FAKE_OUT,
  JSON.stringify({
    argv: process.argv.slice(2),
    stdin,
    cwd: process.cwd(),
    env: {
      ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
      OPENAI_API_KEY: process.env.OPENAI_API_KEY,
      CODEX_API_KEY: process.env.CODEX_API_KEY,
      TARRY_MCP_TOKEN: process.env.TARRY_MCP_TOKEN,
      CODEX_HOME: process.env.CODEX_HOME,
      PATH: process.env.PATH,
      LEAKED: process.env.ANTHROPIC_AUTH_TOKEN ?? process.env.CLAUDE_CODE_OAUTH_TOKEN,
    },
  }),
);
process.stdout.write(readFileSync(process.env.FAKE_FIXTURE, 'utf8'));
process.exit(Number(process.env.FAKE_EXIT ?? 0));
