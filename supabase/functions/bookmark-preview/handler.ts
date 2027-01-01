import type { Authenticate } from '../_shared/auth.ts';
import { HttpError, json, readJson, requireMethod, str, withErrors } from '../_shared/http.ts';
import { fetchPage, isHtml, PreviewTimeoutError, type SafeFetchDeps } from './fetch.ts';
import { type OgFields, parseOg } from './og.ts';
import { assertAllowedUrl, BlockedUrlError, InvalidUrlError, parseWebUrl } from './ssrf.ts';

export interface PreviewDeps extends SafeFetchDeps {
  authenticate: Authenticate;
  /** 0 when the call is allowed, otherwise the seconds to wait. */
  consume(userId: string): Promise<number>;
  timeoutMs?: number;
}

const MAX_URL_LENGTH = 8192;
const EMPTY: OgFields = { title: null, description: null, thumbnail: null };

function refusal(e: unknown): unknown {
  if (e instanceof InvalidUrlError) return new HttpError(400, 'invalid_url');
  if (e instanceof BlockedUrlError) return new HttpError(400, 'blocked_url');
  return e;
}

function readUrl(value: unknown): URL {
  const raw = str(value)?.trim() ?? '';
  try {
    if (raw.length > MAX_URL_LENGTH) throw new InvalidUrlError('too long');
    const url = parseWebUrl(raw);
    assertAllowedUrl(url);
    return url;
  } catch (e) {
    throw refusal(e);
  }
}

/** POST { url } -> title, description and image of the page. A slow or dead page is an answer, not an error. */
export function createHandler(deps: PreviewDeps): (req: Request) => Promise<Response> {
  return withErrors(async (req) => {
    requireMethod(req, 'POST');
    const user = await deps.authenticate(req);
    const url = readUrl((await readJson(req)).url);

    const wait = await deps.consume(user.id);
    if (wait !== 0) throw new HttpError(429, 'rate_limited', undefined, { retry_after_seconds: wait }, { 'Retry-After': String(wait) });

    try {
      const { url: finalUrl, page } = await fetchPage(url, deps, deps.timeoutMs);
      const fields = isHtml(page.contentType) ? parseOg(page.body, page.contentType, finalUrl.href) : EMPTY;
      return json({ url: finalUrl.href, ...fields, reason: null });
    } catch (e) {
      if (e instanceof BlockedUrlError) throw refusal(e);
      const reason = e instanceof PreviewTimeoutError ? 'timeout' : 'fetch_failed';
      // the address is the user's private data and may hold tokens, so only the kind of error is logged
      console.warn(`bookmark-preview ${reason}: ${e instanceof Error ? e.name : 'unknown'}`);
      return json({ url: url.href, ...EMPTY, reason });
    }
  });
}
