// fetch() for the investment API that waits and retries when Cloudflare's rate limit answers 429
// (40 requests per 10 s per IP on /vault/api/). Only reads (GET/HEAD) are retried: a save is never sent twice.
import { retryDelayMs } from '../../lib/invest/rate-limit';

const MAX_RETRIES = 3;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(input, init);
    if (res.status !== 429 || (method !== 'GET' && method !== 'HEAD') || attempt >= MAX_RETRIES) return res;
    await sleep(retryDelayMs(res.headers.get('Retry-After'), attempt));
  }
}
