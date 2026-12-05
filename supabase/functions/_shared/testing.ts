// Test helpers (not imported by any deployed function).
export { assert, assertEquals, assertNotEquals, assertRejects, assertStringIncludes } from 'jsr:@std/assert@1.0.19';

export const UID = '11111111-1111-4111-8111-111111111111';
export const DEV = '22222222-2222-4222-8222-222222222222';

export function req(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Request {
  return new Request(url, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer user-jwt', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** authenticate stub: always the same user */
export const authAs = (id = UID, email: string | null = 'a@example.com', sessionId: string | null = 'sess-1') =>
(_req: Request) => Promise.resolve({ id, email, sessionId, jwt: 'user-jwt' });
