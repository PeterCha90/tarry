import type { SharedState } from '@tarry/shared';

/**
 * Status lines for the Tauri host: one JSON object per line on stdout.
 * `type` is the discriminator.
 */
export type StatusLine =
  | { type: 'booting' }
  | { type: 'ready'; port: number; mcpPort: number; controlToken: string; pid: number; version: string }
  | { type: 'state'; state: SharedState }
  | { type: 'session'; accessToken: string; refreshToken: string; expiresAt: number | null }
  | { type: 'error'; code: string; message: string; fatal: boolean }
  | { type: 'revoked'; reason: 'revoked_at' | 'not_core' | 'device_missing' | 'previously_revoked'; deviceId: string }
  | { type: 'stopped' };

export interface StatusEmitter {
  emit(line: StatusLine): void;
}

export class StdoutStatusEmitter implements StatusEmitter {
  constructor(private readonly write: (s: string) => void = (s) => process.stdout.write(s)) {}
  emit(line: StatusLine): void {
    this.write(`${JSON.stringify(line)}\n`);
  }
}

export class MemoryStatusEmitter implements StatusEmitter {
  readonly lines: StatusLine[] = [];
  emit(line: StatusLine): void {
    this.lines.push(line);
  }
}

/** Process exit codes the host can act on. */
export const EXIT = { OK: 0, CONFIG: 2, REVOKED: 3, FATAL: 1 } as const;
