// Ranking for the quick search (Ctrl+K) and the instrument picker of the quick-add form.
// Case- and diacritics-insensitive ("avere neta" finds „Avere netă”, "sc" finds „Scăderi”).

export interface Searchable { label: string; keywords?: string }

/** Lower case, Romanian diacritics (both cedilla and comma forms) and other accents removed. */
export const fold = (s: string) =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[şș]/gi, 's').replace(/[ţț]/gi, 't').toLowerCase().trim();

/** True when every character of `q` appears in `s` in order (s-c-d → „scăderi”). */
function subsequence(q: string, s: string) {
  let i = 0;
  for (const ch of s) if (ch === q[i]) i++;
  return i === q.length;
}

/**
 * Score of one item for the query (0 = no match). Higher is better:
 * label equals > label starts with > a word of the label starts with > label contains >
 * a keyword starts with > keywords contain > letters in order in the label.
 */
export function score(query: string, item: Searchable): number {
  const q = fold(query);
  if (!q) return 1;
  const label = fold(item.label);
  const words = label.split(/[^a-z0-9]+/).filter(Boolean);
  const kw = fold(item.keywords ?? '');
  const kwWords = kw.split(/[^a-z0-9]+/).filter(Boolean);
  // Every word of the query must match somewhere for multi-word queries ("avere neta", "taxe cass")
  const parts = q.split(/\s+/).filter(Boolean);
  if (parts.length > 1) {
    if (label.includes(q)) return label.startsWith(q) ? 90 : 70;
    const hay = `${label} ${kw}`;
    return parts.every(p => hay.includes(p)) ? 40 : 0;
  }
  if (label === q) return 100;
  if (label.startsWith(q)) return 90;
  if (words.some(w => w.startsWith(q))) return 80;
  if (label.includes(q)) return 70;
  if (kwWords.some(w => w.startsWith(q))) return 50;
  if (kw.includes(q)) return 40;
  if (q.length >= 2 && subsequence(q, label.replace(/[^a-z0-9]/g, ''))) return 20;
  return 0;
}

/** Items that match, best first; equal scores keep their original order. Empty query = all items. */
export function rank<T extends Searchable>(query: string, items: readonly T[], limit = 50): T[] {
  return items
    .map((item, i) => ({ item, i, s: score(query, item) }))
    .filter(x => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map(x => x.item);
}
