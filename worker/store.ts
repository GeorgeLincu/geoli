// Small R2 helpers shared by the investment endpoints (market.ts, alerts.ts, backup.ts, invest.ts, snapshots.ts).
import type { Env } from './index';

/** Every investment file lives under this prefix; index.ts hides it from Files, share links and Markdown pages. */
export const INVEST_PREFIX = 'invest/';

/** Parsed JSON at `key`, or null when missing or unreadable. */
export async function getJson<T>(env: Env, key: string): Promise<T | null> {
  const obj = await env.VAULT.get(key);
  if (!obj) return null;
  try { return JSON.parse(await obj.text()) as T; } catch { return null; }
}

export const putJson = (env: Env, key: string, value: unknown) =>
  env.VAULT.put(key, JSON.stringify(value), { httpMetadata: { contentType: 'application/json' } });

/** All objects under a prefix (paged), capped at `max`. */
export async function listKeys(env: Env, prefix: string, max = 20_000) {
  const out: { key: string; size: number; uploaded: Date }[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.VAULT.list({ prefix, cursor });
    for (const o of page.objects) out.push({ key: o.key, size: o.size, uploaded: o.uploaded });
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor && out.length < max);
  return out;
}

/** Keeps the newest `keep` objects under a prefix whose names sort chronologically (ISO stamps). */
export async function pruneOldest(env: Env, prefix: string, keep: number) {
  const keys = (await listKeys(env, prefix)).map(o => o.key).sort();
  if (keys.length > keep) await env.VAULT.delete(keys.slice(0, keys.length - keep));
}
