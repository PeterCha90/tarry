import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdir } from 'node:fs/promises';
import { childEnv } from '../engines/process.js';
import { errMessage, type Logger } from '../log.js';

export async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => resolve(port));
    });
  });
}

export interface AiMemoryProcessOptions {
  binaryPath: string;
  dataDir: string;
  token?: string;
  port: number;
  /** Override the default `serve` arguments. `{bind}`, `{port}`, `{dataDir}` are substituted. */
  serveArgs?: string[];
}

/** Supervises the ai-memory server: loopback only, restarts a few times if it crashes. */
export class AiMemoryProcess {
  private child: ChildProcess | null = null;
  private stopping = false;
  private restarts = 0;

  constructor(
    private readonly opts: AiMemoryProcessOptions,
    private readonly log: Logger,
    private readonly onExit: (reason: string) => void,
  ) {}

  get baseUrl(): string {
    return `http://127.0.0.1:${this.opts.port}`;
  }

  args(): string[] {
    const bind = `127.0.0.1:${this.opts.port}`;
    const tpl = this.opts.serveArgs ?? ['serve', '--transport', 'http', '--bind', '{bind}', '--data-dir', '{dataDir}'];
    return tpl.map((a) => a.replaceAll('{bind}', bind).replaceAll('{port}', String(this.opts.port)).replaceAll('{dataDir}', this.opts.dataDir));
  }

  async start(): Promise<void> {
    this.stopping = false;
    await mkdir(this.opts.dataDir, { recursive: true });
    this.spawnOnce();
  }

  private spawnOnce(): void {
    const env = childEnv({
      AI_MEMORY_DATA_DIR: this.opts.dataDir,
      AI_MEMORY_AUTH_TOKEN: this.opts.token,
      AI_MEMORY_BEARER_TOKEN: this.opts.token,
    });
    const child = spawn(this.opts.binaryPath, this.args(), { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    this.child = child;
    child.stdout.on('data', (c: Buffer) => this.log.debug('ai-memory', c.toString('utf8').trim().slice(0, 500)));
    child.stderr.on('data', (c: Buffer) => this.log.debug('ai-memory!', c.toString('utf8').trim().slice(0, 500)));
    child.once('error', (e) => {
      this.log.error('ai-memory failed to start', errMessage(e));
      this.child = null;
      this.onExit(`spawn_error: ${errMessage(e)}`);
    });
    child.once('exit', (code, sig) => {
      this.child = null;
      if (this.stopping) return;
      this.log.warn('ai-memory exited', { code, sig });
      if (this.restarts < 3) {
        this.restarts++;
        setTimeout(() => !this.stopping && this.spawnOnce(), 1000 * this.restarts).unref();
      } else {
        this.onExit(`exited: ${code ?? sig}`);
      }
    });
  }

  async stop(): Promise<void> {
    this.stopping = true;
    const c = this.child;
    if (!c) return;
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => {
        c.kill('SIGKILL');
        resolve();
      }, 4000);
      c.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
      c.kill('SIGTERM');
    });
  }
}
