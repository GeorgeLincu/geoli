// "Stare sistem" (/vault/invest/date/, GET /vault/api/invest/health): did the daily cron, BNR, prices,
// long history and e-mails work? Pure shaping of the status files the Worker already writes:
//
//   invest/market-status.json   MarketStatus (worker/market.ts)
//   invest/alerts-state.json    AlertState (worker/alerts.ts), last 30 sends
//   invest/monthly-state.json   MonthlyState (worker/monthly.ts)
//   invest/history/index.json   HistoryIndex (worker/alerts.ts)
//
// The report carries no amounts: no prices, quantities or e-mail subjects (only the kinds of e-mail).
import type { Instrument, Transaction } from './types';
import { parsePriceSource, daysBetween, type MarketStatus } from './market';
import type { AlertState } from './alerts';
import { heldQuantities } from './alerts';
import type { MonthlyState, MonthlySettings } from './monthly';
import { dueMonth } from './monthly';
import type { HistoryIndex } from './drawdown';
import { isGovBond } from './gov-bonds';

export type HealthLevel = 'ok' | 'warn' | 'error';
export type HealthArea = 'run' | 'fx' | 'prices' | 'history' | 'email' | 'monthly';

export interface HealthProblem {
  level: Exclude<HealthLevel, 'ok'>;
  area: HealthArea;
  /** What is wrong, in Romanian */
  message: string;
  /** What George can do about it, in Romanian */
  action: string;
}

export type PriceKind = 'ok' | 'stale' | 'error' | 'pending' | 'manual' | 'face' | 'invalid';

export interface InstrumentHealth {
  id: string;
  name: string;
  symbol: string | null;
  held: boolean;
  kind: PriceKind;
  /** Latest price date in the store (YYYY-MM-DD) */
  lastDate: string | null;
  message: string | null;
  checkedAt: string | null;
}

export interface HistoryHealth { id: string; name: string; ok: boolean; from: string | null; to: string | null; fetchedAt: string | null; message: string | null }

export type EmailKind = 'alert' | 'alert-test' | 'monthly' | 'monthly-test';
export interface EmailHealth { at: string; kind: EmailKind; /** Alert kinds (drawdown, stale…) or the month for the summary */ what: string[]; ok: boolean; error: string | null }

export interface HealthReport {
  level: HealthLevel;
  /** One sentence for the top of the card and the dashboard line */
  summary: string;
  problems: HealthProblem[];
  run: {
    lastRun: string | null;
    lastTrigger: 'cron' | 'manual' | null;
    /** Last run started by the Cloudflare cron (null = never seen) */
    lastCronRun: string | null;
    /** Weekdays with no cron run since the last one (null = never ran) */
    missedWeekdays: number | null;
  };
  fx: { ok: boolean | null; latestDate: string | null; message: string | null; checkedAt: string | null };
  instruments: InstrumentHealth[];
  history: HistoryHealth[];
  alerts: { enabled: boolean; lastRun: string | null };
  monthly: { enabled: boolean; lastSent: string | null; due: string | null };
  emailConfigured: boolean;
  /** Newest first, at most EMAILS_SHOWN */
  emails: EmailHealth[];
}

export interface HealthInput {
  /** ISO timestamp of the check */
  now: string;
  market: MarketStatus | null;
  instruments: readonly Pick<Instrument, 'id' | 'name' | 'priceSource' | 'assetClass' | 'ticker' | 'faceValue'>[];
  transactions: readonly Transaction[];
  /** instrument id → latest price date in the price store */
  latestPrices: Readonly<Record<string, string>>;
  history: HistoryIndex | null;
  alertsEnabled: boolean;
  alertState: AlertState | null;
  monthlySettings: MonthlySettings;
  monthlyState: MonthlyState | null;
  /** send_email binding present and an owner address set */
  emailConfigured: boolean;
}

export const EMAILS_SHOWN = 10;
/** Calendar days without a new price/BNR rate before it counts as stale (same as isStale) */
export const STALE_DAYS = 5;
/** UTC hour after which today's two cron runs (17:45 and 21:30 UTC) should both have happened */
export const CRON_DONE_HOUR_UTC = 22;
/** Missed weekdays from which a missing cron run is an error, not a warning */
export const MISSED_ERROR = 3;

/** 2026-12-12 → 12.12 */
export const shortDate = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

const isWeekday = (iso: string) => { const d = new Date(`${iso}T00:00:00Z`).getUTCDay(); return d !== 0 && d !== 6; };
const nextDay = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/**
 * Weekdays after `lastCronDay` on which the cron should have run by `now`: every weekday strictly between
 * the two dates, plus today once both of today's runs are past (CRON_DONE_HOUR_UTC).
 */
export function missedWeekdays(lastCronDay: string, now: string): number {
  const today = now.slice(0, 10);
  const todayDone = new Date(now).getUTCHours() >= CRON_DONE_HOUR_UTC;
  let n = 0;
  // Cap the walk: a year of silence is already "very many"
  for (let d = nextDay(lastCronDay), i = 0; d <= today && i < 400; d = nextDay(d), i++) {
    if (!isWeekday(d)) continue;
    if (d < today || todayDone) n++;
  }
  return n;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);
const ALERT_KINDS = new Set(['drawdown', 'stale', 'du', 'maturity', 'reinvest', 'realestate']);

export function buildHealth(inp: HealthInput): HealthReport {
  const today = inp.now.slice(0, 10);
  const problems: HealthProblem[] = [];
  const m = inp.market;

  // ── Cron run ──
  const lastCronRun = m?.lastCronRun ?? (m?.lastTrigger === 'cron' ? m.lastRun ?? null : null);
  const missed = lastCronRun ? missedWeekdays(lastCronRun.slice(0, 10), inp.now) : null;
  const runAction = 'Apasă „Actualizează acum” pe Panou ca să ai date la zi. Dacă nici în seara următoare nu rulează singură, deschide Cloudflare → Workers & Pages → geoli → Settings → Trigger events și verifică să existe cele două programări (Cron).';
  if (!lastCronRun) {
    problems.push({
      level: 'warn', area: 'run',
      message: m?.lastRun
        ? 'Actualizarea automată n-a rulat încă (doar cea pornită de tine).'
        : 'Actualizarea automată n-a rulat încă.',
      action: 'Normal imediat după publicare: rulează singură în zilele lucrătoare, seara (19:45 și 23:30 ora României iarna). Revino mâine. ' + runAction,
    });
  } else if (missed && missed > 0) {
    problems.push({
      level: missed >= MISSED_ERROR ? 'error' : 'warn', area: 'run',
      message: missed >= MISSED_ERROR
        ? `Actualizarea automată n-a rulat în ultimele ${missed} zile lucrătoare (ultima: ${shortDate(lastCronRun)}).`
        : `Actualizarea automată n-a rulat în ${plural(missed, 'ultima zi lucrătoare', 'zile lucrătoare')} (ultima: ${shortDate(lastCronRun)}).`,
      action: runAction,
    });
  }

  // ── BNR ──
  const fx = m?.fx;
  const fxOk = m ? !!fx?.ok : null;
  if (m && fx && !fx.ok && fx.checkedAt) {
    problems.push({
      level: 'warn', area: 'fx',
      message: `Cursul BNR nu s-a putut lua la ultima rulare${fx.message ? `: ${fx.message}` : ''}.`,
      action: 'De obicei se rezolvă singur la rularea următoare (site-ul BNR e uneori indisponibil). Dacă rămâne așa 2–3 zile, folosește „Actualizează acum” pe Panou.',
    });
  }
  if (fx?.latestDate && daysBetween(fx.latestDate, today) > STALE_DAYS) {
    problems.push({
      level: 'warn', area: 'fx',
      message: `Cursul BNR nu s-a mai actualizat din ${shortDate(fx.latestDate)}.`,
      action: 'În preajma sărbătorilor BNR nu publică; altfel apasă „Actualizează acum” pe Panou.',
    });
  }

  // ── Prices ──
  const held = heldQuantities(inp.transactions);
  const instruments: InstrumentHealth[] = inp.instruments.map(i => {
    const st = m?.instruments[i.id];
    const src = parsePriceSource(i.priceSource);
    const lastDate = maxDate(inp.latestPrices[i.id], st?.ok ? st.lastDate : undefined);
    const base = {
      id: i.id, name: i.name, symbol: src?.symbol ?? null, held: (held.get(i.id) ?? 0) > 1e-9,
      lastDate, checkedAt: st?.checkedAt ?? null,
    };
    if (!src || isGovBond(i as Instrument)) {
      if (isGovBond(i as Instrument)) {
        return i.faceValue !== undefined
          ? { ...base, kind: 'face', message: 'Titlu de stat: evaluat la valoarea nominală' }
          : { ...base, kind: 'manual', message: 'Titlu de stat fără valoare nominală: evaluat la cost' };
      }
      if (i.priceSource) return { ...base, kind: 'invalid', message: `Sursă de preț invalidă: „${i.priceSource}”` };
      return { ...base, kind: 'manual', message: 'Fără sursă automată (preț manual)' };
    }
    if (!st) return { ...base, kind: 'pending', message: 'Încă neverificat: se ia la următoarea actualizare' };
    if (!st.ok) return { ...base, kind: 'error', message: st.message ?? 'Eroare necunoscută' };
    if (!lastDate || daysBetween(lastDate, today) > STALE_DAYS) {
      return { ...base, kind: 'stale', message: lastDate ? `Ultimul preț: ${shortDate(lastDate)}` : 'Niciun preț primit încă' };
    }
    return { ...base, kind: 'ok', message: st.message ?? null };
  });

  // Problems only for what George holds: a sold instrument with a dead ticker shouldn't keep the card red
  const relevant = instruments.filter(i => i.held);
  for (const i of relevant.filter(r => r.kind === 'error')) {
    problems.push({
      level: 'warn', area: 'prices',
      message: `Prețul pentru ${i.name} nu s-a putut lua: ${i.message}.`,
      action: 'Verifică în Portofoliu → Instrumente sursa de preț (de ex. xetra:VWCE). Până se rezolvă, poți pune un preț manual pe Panou → Prețuri și cursuri.',
    });
  }
  for (const i of relevant.filter(r => r.kind === 'invalid')) {
    problems.push({
      level: 'warn', area: 'prices',
      message: `${i.name}: ${i.message}.`,
      action: 'Corectează sursa în Portofoliu → Instrumente (forma bursă:simbol, de ex. xetra:VWCE) sau las-o goală pentru preț manual.',
    });
  }
  const stale = relevant.filter(r => r.kind === 'stale');
  if (stale.length) {
    const dates = stale.map(s => s.lastDate).filter((d): d is string => !!d).sort();
    problems.push({
      level: 'warn', area: 'prices',
      message: dates.length
        ? `Prețurile nu s-au mai actualizat din ${shortDate(dates[0])} (${stale.map(s => s.name).join(', ')}).`
        : `Niciun preț primit încă pentru ${stale.map(s => s.name).join(', ')}.`,
      action: 'Apasă „Actualizează acum” pe Panou. Dacă rămân vechi, bursa poate fi închisă (sărbători) sau simbolul s-a schimbat: verifică sursa în Portofoliu → Instrumente.',
    });
  }

  // ── Long history ──
  const names = new Map(inp.instruments.map(i => [i.id, i.name]));
  const history: HistoryHealth[] = Object.entries(inp.history?.instruments ?? {}).map(([id, e]) => ({
    id, name: names.get(id) ?? id, ok: e.ok, from: e.from || null, to: e.to || null, fetchedAt: e.fetchedAt || null, message: e.message ?? null,
  })).sort((a, b) => a.name.localeCompare(b.name, 'ro'));
  const failedHistory = history.filter(h => !h.ok && instruments.find(i => i.id === h.id)?.held);
  if (failedHistory.length) {
    problems.push({
      level: 'warn', area: 'history',
      message: `Istoricul lung lipsește pentru ${failedHistory.map(h => h.name).join(', ')}.`,
      action: 'Pe pagina Scăderi apasă „Descarcă istoricul lipsă”. Fără el, scăderea de la maxim se calculează doar din prețurile zilnice.',
    });
  }

  // ── E-mails ──
  const emails: EmailHealth[] = [
    ...(inp.alertState?.log ?? []).map(e => ({
      at: e.at, kind: (e.test ? 'alert-test' : 'alert') as EmailKind,
      what: e.kinds.filter(k => ALERT_KINDS.has(k)), ok: e.ok, error: e.ok ? null : (e.error ?? 'Eroare necunoscută'),
    })),
    ...(inp.monthlyState?.log ?? []).map(e => ({
      at: e.at, kind: (e.message === 'test' ? 'monthly-test' : 'monthly') as EmailKind,
      what: [e.month], ok: e.ok, error: e.ok ? null : (e.message ?? 'Eroare necunoscută'),
    })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, EMAILS_SHOWN);

  const mailAction = 'Pe pagina Scăderi trimite un e-mail de test. Dacă eșuează, adresa ta trebuie să fie confirmată în Cloudflare → Email Routing → Destination addresses (și uită-te în Spam).';
  const sending = inp.alertsEnabled || inp.monthlySettings.enabled;
  if (sending && !inp.emailConfigured) {
    problems.push({ level: 'error', area: 'email', message: 'E-mailurile sunt pornite, dar trimiterea nu e configurată pe server.', action: 'Spune-i lui Claude: lipsește legătura de e-mail a Worker-ului (send_email) sau adresa din INVEST_EMAILS.' });
  }
  const lastMail = emails[0];
  if (lastMail && !lastMail.ok) {
    problems.push({ level: 'error', area: 'email', message: `Ultimul e-mail a eșuat (${shortDate(lastMail.at.slice(0, 10))}): ${lastMail.error}.`, action: mailAction });
  }

  // ── Monthly summary ──
  const due = dueMonth(inp.monthlySettings, inp.monthlyState ?? { version: 1, log: [] }, today);
  // The first weekday run of the month sends it; from the 5th on a missing summary is worth a look
  if (due && Number(today.slice(8, 10)) >= 5 && inp.emailConfigured) {
    problems.push({
      level: 'warn', area: 'monthly',
      message: `Rezumatul lunar pentru ${due.slice(5, 7)}.${due.slice(0, 4)} nu s-a trimis încă.`,
      action: 'Se încearcă din nou la fiecare rulare automată. Poți trimite un test din Rapoarte → Rezumat lunar pe e-mail.',
    });
  }

  const level: HealthLevel = problems.some(p => p.level === 'error') ? 'error' : problems.length ? 'warn' : 'ok';
  problems.sort((a, b) => (a.level === b.level ? 0 : a.level === 'error' ? -1 : 1));
  const summary = level === 'ok'
    ? `Totul merge. Ultima actualizare automată: ${shortDate(lastCronRun!.slice(0, 10))}.`
    : problems.length === 1 ? problems[0].message
      : `${problems[0].message.replace(/\.$/, '')}, și ${plural(problems.length - 1, 'încă o problemă', 'alte probleme')}.`;

  return {
    level, summary, problems,
    run: { lastRun: m?.lastRun ?? null, lastTrigger: m?.lastTrigger ?? null, lastCronRun, missedWeekdays: missed },
    fx: { ok: fxOk, latestDate: fx?.latestDate ?? null, message: fx?.ok ? null : (fx?.message ?? null), checkedAt: fx?.checkedAt ?? null },
    instruments, history,
    alerts: { enabled: inp.alertsEnabled, lastRun: inp.alertState?.lastRun ?? null },
    monthly: { enabled: inp.monthlySettings.enabled, lastSent: inp.monthlyState?.lastSent ?? null, due },
    emailConfigured: inp.emailConfigured,
    emails,
  };
}

function maxDate(a: string | undefined, b: string | undefined): string | null {
  if (!a) return b ?? null;
  if (!b) return a;
  return a > b ? a : b;
}
