import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';

// A stand-in for the server: every new code removes the earlier unused one, and answers arrive late.
const server = { live: null as string | null, inFlight: 0, maxInFlight: 0, calls: 0 };
const createPairingCode = vi.fn(async () => {
  server.calls += 1;
  server.inFlight += 1;
  server.maxInFlight = Math.max(server.maxInFlight, server.inFlight);
  const code = String(100000 + server.calls);
  // earlier calls answer later than newer ones, the worst case for overlapping requests
  await new Promise((r) => setTimeout(r, Math.max(5, 60 - server.calls * 15)));
  server.live = code;
  server.inFlight -= 1;
  return { code, expiresAt: new Date(Date.now() + 300_000).toISOString(), qrPayload: `tarry://pair?code=${code}` };
});
vi.mock('../../../data/hooks', () => ({ useCoreStatus: () => ({ createPairingCode }) }));

const { PairingPanel } = await import('./PairingStep');
const shown = () => screen.getByTestId('pairing-code').textContent?.replace(/\s/g, '');

describe('PairingPanel', () => {
  it('shows only a code the server still holds, even when requests pile up', async () => {
    const user = userEvent.setup();
    render(
      <StrictMode>
        <PairingPanel />
      </StrictMode>,
    );
    await user.click(screen.getByRole('button', { name: '새 코드' }));
    await user.click(screen.getByRole('button', { name: '새 코드' }));
    await waitFor(() => expect(shown()).toMatch(/^\d{6}$/));
    await new Promise((r) => setTimeout(r, 150));
    expect(server.maxInFlight).toBe(1);
    expect(shown()).toBe(server.live);
  });
});
