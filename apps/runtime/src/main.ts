import { readFile } from 'node:fs/promises';
import { ConfigError, loadRawConfig, parseArgs } from './config.js';
import { createLogger } from './log.js';
import { Runtime } from './runtime.js';
import { EXIT, StdoutStatusEmitter } from './status.js';

async function main(): Promise<void> {
  const status = new StdoutStatusEmitter();
  const args = parseArgs(process.argv.slice(2));
  let raw: unknown;
  try {
    raw = await loadRawConfig(args);
  } catch (e) {
    status.emit({ type: 'error', code: 'config', message: e instanceof ConfigError ? e.message : (e as Error).message, fatal: true });
    process.exit(EXIT.CONFIG);
  }
  const level = (raw as { logLevel?: 'debug' | 'info' | 'warn' | 'error' } | null)?.logLevel ?? 'info';
  const log = createLogger(level);

  let exiting = false;
  const runtime = new Runtime({
    config: raw,
    status,
    log,
    onExit: (code) => {
      if (exiting) return;
      exiting = true;
      // Let stdout flush before exiting.
      setTimeout(() => process.exit(code), 50);
    },
    reloadSource: args.configPath ? async () => JSON.parse(await readFile(args.configPath as string, 'utf8')) : undefined,
  });

  const shutdown = (why: string) => {
    log.info(`shutting down (${why})`);
    void runtime.stop().finally(() => {
      if (!exiting) {
        exiting = true;
        setTimeout(() => process.exit(EXIT.OK), 50);
      }
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  // The Tauri host closing our stdin means it is gone: do not outlive it.
  if (!args.configPath) {
    process.stdin.on('end', () => shutdown('stdin closed'));
    process.stdin.resume();
  }
  process.on('unhandledRejection', (e) => log.error('unhandledRejection', e));

  await runtime.start();
}

main().catch((e) => {
  process.stderr.write(`fatal: ${(e as Error).stack ?? e}\n`);
  process.exit(EXIT.FATAL);
});
