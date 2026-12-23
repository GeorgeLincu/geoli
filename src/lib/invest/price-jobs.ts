// Which instruments the daily price job fetches (worker/market.ts) and which it skips, with the reason shown in
// „Prețuri și cursuri” / „Stare sistem”. Government bonds are valued at face value, so they are never fetched;
// instruments no longer held (except the benchmark) are not refreshed either; what George holds goes first.
import type { Instrument, Transaction } from './types';
import { parsePriceSource } from './market';
import { isGovBond } from './gov-bonds';
import { heldQuantities } from './alerts';

export interface SkippedPrice { id: string; ok: boolean; message: string }
export interface PricePlan { fetch: Instrument[]; skipped: SkippedPrice[] }

export const GOV_BOND_NO_PRICE = 'Titlu de stat: evaluat la valoarea nominală, fără preț de piață';
export const NOT_HELD = 'Nu mai e în portofoliu: prețul nu se mai actualizează';

/** Has a valid automatic source and is not a government bond. */
export const autoPriceable = (i: Instrument) => !!parsePriceSource(i.priceSource) && !isGovBond(i);

export function planPriceFetch(
  instruments: readonly Instrument[], transactions: readonly Transaction[], benchmarkId: string | undefined, max: number,
): PricePlan {
  const held = heldQuantities(transactions);
  const isHeld = (i: Instrument) => (held.get(i.id) ?? 0) > 1e-9;
  const skipped: SkippedPrice[] = [];
  const wanted: Instrument[] = [];
  for (const i of instruments) {
    if (isGovBond(i)) { skipped.push({ id: i.id, ok: true, message: GOV_BOND_NO_PRICE }); continue; }
    if (!parsePriceSource(i.priceSource)) {
      skipped.push(i.priceSource
        ? { id: i.id, ok: false, message: `Sursă de preț invalidă: „${i.priceSource}” — folosește „Găsește bursa” la instrument` }
        : { id: i.id, ok: false, message: 'Fără sursă automată (preț manual)' });
      continue;
    }
    if (!isHeld(i) && i.id !== benchmarkId) { skipped.push({ id: i.id, ok: true, message: NOT_HELD }); continue; }
    wanted.push(i);
  }
  // Held first (stable order otherwise), the benchmark after them
  wanted.sort((a, b) => Number(isHeld(b)) - Number(isHeld(a)));
  for (const i of wanted.slice(max)) skipped.push({ id: i.id, ok: false, message: `Peste limita de ${max} instrumente pe rulare` });
  return { fetch: wanted.slice(0, max), skipped };
}
