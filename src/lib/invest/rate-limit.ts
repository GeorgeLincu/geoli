// Wait before retrying a read that got 429 (Cloudflare rate limit on /vault/api/: 40 requests per 10 s).

/** Retry-After in seconds (capped at 15 s), else 3 s, 6 s, 12 s… */
export function retryDelayMs(retryAfter: string | null, attempt: number): number {
  const s = retryAfter !== null && /^\d+$/.test(retryAfter.trim()) ? Number(retryAfter) : NaN;
  if (Number.isFinite(s) && s > 0) return Math.min(s, 15) * 1000;
  return Math.min(3000 * 2 ** attempt, 15_000);
}

/** Consecutive years from `from` to `to` (inclusive), at most `max`; [] when the range is invalid. */
export function yearRange(from: number, to: number, max = 40): number[] {
  if (!Number.isInteger(from) || !Number.isInteger(to) || from > to || to - from + 1 > max) return [];
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}
