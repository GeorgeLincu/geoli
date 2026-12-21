// Structural validation for the invest/ JSON documents. Used by the Worker before every save
// (and testable with vitest). It checks shape and types, not business rules.
import {
  SCHEMA_VERSION, ACCOUNT_TYPES, CURRENCIES, TX_TYPES, DOC_NAMES, IMPORT_FIELDS,
  NET_WORTH_ASSET_CATEGORIES, LIABILITY_KINDS,
  type DocName,
  GOAL_PRIORITIES,
  LEAD_STATUSES, INSTALL_STATES, HEATING_KINDS, SEISMIC_STATES, PROPERTY_CONDITIONS, NEW_BUILD_CATEGORIES, NEW_BUILD_STATUSES, TRANCHE_KEYS,
} from './types';

export const MAX_DOC_BYTES = 5 * 1024 * 1024;

type Check = (v: unknown, path: string, errs: string[]) => void;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const str = (max = 500): Check => (v, p, e) => { if (typeof v !== 'string' || v.length > max) e.push(`${p}: text expected (max ${max})`); };
const num: Check = (v, p, e) => { if (typeof v !== 'number' || !Number.isFinite(v)) e.push(`${p}: number expected`); };
const bool: Check = (v, p, e) => { if (typeof v !== 'boolean') e.push(`${p}: true/false expected`); };
const date: Check = (v, p, e) => { if (typeof v !== 'string' || !DATE.test(v)) e.push(`${p}: date YYYY-MM-DD expected`); };
const oneOf = (allowed: readonly string[]): Check => (v, p, e) => { if (typeof v !== 'string' || !allowed.includes(v)) e.push(`${p}: one of ${allowed.join(', ')}`); };
const range = (min: number, max: number, int = false): Check => (v, p, e) => {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (int && !Number.isInteger(v))) {
    e.push(`${p}: ${int ? 'whole ' : ''}number between ${min} and ${max} expected`);
  }
};
const anyObj: Check = (v, p, e) => { if (!isObj(v)) e.push(`${p}: object expected`); };

/** required keys = true, optional = false */
function record(fields: Record<string, [Check, boolean]>, { strict = true } = {}): Check {
  return (v, p, e) => {
    if (!isObj(v)) { e.push(`${p}: object expected`); return; }
    for (const [k, [check, required]] of Object.entries(fields)) {
      if (v[k] === undefined) { if (required) e.push(`${p}.${k}: required`); continue; }
      check(v[k], `${p}.${k}`, e);
    }
    if (strict) for (const k of Object.keys(v)) if (!(k in fields)) e.push(`${p}.${k}: unknown field`);
  };
}
function list(item: Check, max = 100_000): Check {
  return (v, p, e) => {
    if (!Array.isArray(v)) { e.push(`${p}: list expected`); return; }
    if (v.length > max) { e.push(`${p}: too many items (max ${max})`); return; }
    v.forEach((x, i) => { if (e.length < 50) item(x, `${p}[${i}]`, e); });
  };
}
const id = str(64);

const ASSET_CLASSES = ['equity', 'bond', 'gov_bond', 'gold', 'cash', 'real_estate', 'pension', 'other'];
/** Object whose keys are asset classes and whose values pass `item`. */
const byClass = (item: Check): Check => (v, p, e) => {
  if (!isObj(v)) { e.push(`${p}: object expected`); return; }
  for (const [k, x] of Object.entries(v)) {
    if (!ASSET_CLASSES.includes(k)) e.push(`${p}.${k}: unknown asset class`);
    else item(x, `${p}.${k}`, e);
  }
};
const projection = record({
  planToAge: [num, false],
  assumptions: [byClass(record({ ret: [num, true], vol: [num, true] })), false],
  weights: [byClass(num), false], correlation: [num, false], returnOverride: [range(-0.5, 0.5), false],
  mcMode: [oneOf(['normal', 'bootstrap']), false], mcRuns: [num, false], mcSeed: [num, false],
  history: [list(record({ year: [num, true], returns: [byClass(num), true] }), 300), false],
  historySource: [str(500), false],
});

const retirement = record({
  strategy: [oneOf(['constant', 'guardrails', 'vpw', 'floorCeiling']), false], initial: [oneOf(['spending', 'swr']), false],
  gkGuard: [num, false], gkAdjust: [num, false], gkMinYearsLeft: [num, false], floor: [num, false], ceiling: [num, false],
  vpwReturn: [num, false],
  glidepath: [list(record({ age: [num, true], weights: [byClass(num), true] }), 50), false],
  incomes: [list(record({
    id: [id, true], kind: [oneOf(['pillar2', 'pillar3', 'state', 'other']), true], label: [str(120), false],
    amount: [num, true], startAge: [num, true], endAge: [num, false],
  }), 50), false],
  gainShare: [num, false], accountType: [oneOf(['foreign_broker', 'ro_broker']), false], eurRon: [num, false],
});

const settings = record({
  birthYear: [num, false], baseCurrency: [oneOf(['EUR']), true], monthlyContribution: [num, false],
  contributionGrowth: [num, false], yearsToInvest: [num, false], retirementSpending: [num, false],
  swr: [num, false], inflation: [num, false], manualCapital: [num, false],
  projection: [projection, false], retirement: [retirement, false],
  benchmarkInstrumentId: [id, false],
});
const account = record({
  id: [id, true], name: [str(120), true], type: [oneOf(ACCOUNT_TYPES), true], institution: [str(120), false],
  currency: [oneOf(CURRENCIES), true], notes: [str(2000), false], closed: [bool, false],
});
const instrument = record({
  id: [id, true], ticker: [str(32), false], isin: [str(12), false], name: [str(160), true],
  assetClass: [oneOf(['equity', 'bond', 'gov_bond', 'gold', 'cash', 'real_estate', 'pension', 'other']), true],
  region: [oneOf(['global', 'us', 'europe', 'romania', 'emerging', 'developed_ex_us', 'other']), true],
  currency: [oneOf(CURRENCIES), true], distribution: [oneOf(['accumulating', 'distributing']), false],
  priceSource: [str(80), false], coupon: [num, false], maturity: [date, false], faceValue: [num, false],
  ter: [range(0, 0.2), false],
});
const transaction = record({
  id: [id, true], date: [date, true], type: [oneOf(TX_TYPES), true], accountId: [id, true],
  instrumentId: [id, false], quantity: [num, false], price: [num, false], amount: [num, false],
  currency: [oneOf(CURRENCIES), true], fees: [num, false], withheldTax: [num, false],
  toAccountId: [id, false], note: [str(500), false],
});
const target = record({
  id: [id, true], label: [str(120), true],
  assetClass: [oneOf(['equity', 'bond', 'gov_bond', 'gold', 'cash', 'real_estate', 'pension', 'other']), true],
  region: [oneOf(['global', 'us', 'europe', 'romania', 'emerging', 'developed_ex_us', 'other']), false],
  instrumentId: [id, false], weight: [num, true], band: [num, false],
});
const scenario = record({ id: [id, true], name: [str(120), true], settings: [settings, true], createdAt: [str(40), true] });

const pricePoint = record({ instrumentId: [id, true], date: [date, true], price: [num, true], note: [str(200), false] });
const fxRate = record({ date: [date, true], currency: [oneOf(CURRENCIES), true], ron: [num, true], note: [str(200), false] });
const pensionValue = record({ id: [id, true], accountId: [id, true], date: [date, true], value: [num, true], note: [str(200), false] });

/** Object with free text keys (max 200 chars, max `max` entries) whose values pass `item`. */
const strMap = (item: Check, max = 500): Check => (v, p, e) => {
  if (!isObj(v)) { e.push(`${p}: object expected`); return; }
  const entries = Object.entries(v);
  if (entries.length > max) { e.push(`${p}: too many entries (max ${max})`); return; }
  for (const [k, x] of entries) {
    if (k.length > 200) e.push(`${p}: key too long`);
    else item(x, `${p}.${k}`, e);
  }
};
const importColumns: Check = (v, p, e) => {
  if (!isObj(v)) { e.push(`${p}: object expected`); return; }
  for (const [k, x] of Object.entries(v)) {
    if (!(IMPORT_FIELDS as readonly string[]).includes(k)) e.push(`${p}.${k}: unknown field`);
    else str(200)(x, `${p}.${k}`, e);
  }
};
const importPreset = record({
  id: [id, true], name: [str(120), true], delimiter: [oneOf(['auto', ',', ';', '	']), true],
  decimal: [oneOf(['auto', ',', '.']), true], dateOrder: [oneOf(['dmy', 'mdy', 'ymd']), true],
  headerRow: [num, false], columns: [importColumns, true],
  typeMap: [strMap(oneOf([...TX_TYPES, 'skip', 'withholding'])), true], typeFromSign: [bool, false],
  accountMap: [strMap(id), false], defaultAccountId: [id, false], defaultCurrency: [oneOf(CURRENCIES), false],
  statusKeep: [list(str(80), 50), false], priceFromAmount: [bool, false],
});

const month = (v: unknown, p: string, e: string[]) => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > 12) e.push(`${p}: month 1–12 expected`);
};
const couponFreq: Check = (v, p, e) => { if (v !== 1 && v !== 2 && v !== 4 && v !== 12) e.push(`${p}: 1, 2, 4 or 12 expected`); };
const calendar = record({
  dividends: [list(record({
    id: [id, true], instrumentId: [id, true], mode: [oneOf(['manual', 'lastYear']), true],
    months: [list(month, 12), false], day: [num, false], perUnit: [num, false],
    currency: [oneOf(CURRENCIES), false], note: [str(500), false],
  }), 500), false],
  planned: [list(record({
    id: [id, true], date: [date, true], label: [str(120), true], amount: [num, true], currency: [oneOf(CURRENCIES), true],
    repeat: [oneOf(['none', 'monthly', 'quarterly', 'yearly']), false], until: [date, false], taxRate: [num, false],
    note: [str(500), false],
  }), 500), false],
  bonds: [list(record({ instrumentId: [id, true], frequency: [couponFreq, true] }), 2000), false],
  reinvest: [list(record({
    instrumentId: [id, true], maturity: [date, true], remind: [bool, true], daysBefore: [num, true], note: [str(500), false],
  }), 2000), false],
});

const datedValue = record({ date: [date, true], value: [range(0, 1e12), true], note: [str(200), false] });
const netWorthAsset = record({
  id: [id, true], name: [str(120), true], category: [oneOf(NET_WORTH_ASSET_CATEGORIES), true],
  currency: [oneOf(CURRENCIES), true], liquid: [bool, false], emergency: [bool, false], notes: [str(2000), false],
  values: [list(datedValue, 5000), true],
});
const liability = record({
  id: [id, true], name: [str(120), true], kind: [oneOf(LIABILITY_KINDS), true], currency: [oneOf(CURRENCIES), true],
  rate: [range(0, 1), false], monthlyPayment: [range(0, 1e9), false], notes: [str(2000), false],
  balances: [list(datedValue, 5000), true],
});
const netWorth = record({
  assets: [list(netWorthAsset, 500), true], liabilities: [list(liability, 500), true],
  monthlyExpenses: [range(0, 1e9), false],
});

const versionCheck: Check = (v, p, e) => { if (v !== SCHEMA_VERSION) e.push(`${p}: must be ${SCHEMA_VERSION}`); };

const yearMonth: Check = (v, p, e) => { if (typeof v !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(v)) e.push(`${p}: month YYYY-MM expected`); };
const rate = range(-0.1, 1);
const reParam = record({ value: [num, true], source: [str(1000), false], verifiedOn: [date, false], confirmed: [bool, false], note: [str(2000), false] });
const realEstate = record({
  scenarios: [list(record({
    id: [id, true], name: [str(160), true], use: [oneOf(['home', 'rental']), true],
    priceEur: [range(0, 1e9), true], purchaseDate: [date, true], downPct: [range(0, 1), true], eurRon: [range(0.01, 100), false],
    costs: [list(record({ id: [id, true], label: [str(160), true], amount: [range(0, 1e9), true], currency: [oneOf(CURRENCIES), true] }), 50), true],
    loan: [record({
      principalRon: [range(0, 1e10), false], months: [range(1, 600, true), true], type: [oneOf(['annuity', 'decreasing']), true],
      startMonth: [yearMonth, true], fixedRate: [rate, true], fixedMonths: [range(0, 600, true), true],
      ircc: [rate, false], margin: [rate, false], irccScenarios: [list(range(-0.2, 0.2), 6), false],
      upfrontFeesRon: [range(0, 1e8), false], monthlyFeeRon: [range(0, 1e6), false],
      lifeInsuranceRate: [range(0, 0.2), false], propertyInsuranceRon: [range(0, 1e7), false],
    }), false],
    prepayments: [list(record({
      id: [id, true], kind: [oneOf(['once', 'recurring']), true], amountRon: [range(0, 1e10), true], month: [yearMonth, true],
      count: [range(1, 600, true), false], everyMonths: [range(1, 120, true), false], effect: [oneOf(['term', 'installment']), true],
      done: [list(yearMonth, 600), false], note: [str(500), false],
    }), 200), true],
    rent: [record({
      monthlyEur: [range(0, 1e7), false], occupancy: [range(0, 1), false], managementPct: [range(0, 1), false],
      maintenancePct: [range(0, 0.5), false], otherYearlyEur: [range(0, 1e8), false], growth: [range(-0.5, 1), false],
    }), false],
    appreciation: [range(-0.5, 1), false], holdYears: [range(1, 60, true), false], sellCostPct: [range(0, 0.5), false],
    monthlyIncomeRon: [range(0, 1e8), false], otherDebtRon: [range(0, 1e8), false],
    status: [oneOf(['draft', 'bought']), true], netWorthAssetId: [id, false], netWorthLiabilityId: [id, false], note: [str(2000), false],
  }), 50), true],
  params: [(v, p, e) => {
    if (!isObj(v)) { e.push(`${p}: object expected`); return; }
    for (const [k, x] of Object.entries(v)) {
      if (k.length > 64) { e.push(`${p}: key too long`); continue; }
      reParam(x, `${p}.${k}`, e);
    }
  }, false],
  compare: [list(id, 3), false],
});


const intIn = (min: number, max: number) => range(min, max, true);
const propertyLead = record({
  id: [id, true], title: [str(200), true], status: [oneOf(LEAD_STATUSES), true], createdAt: [date, true], updatedAt: [date, true],
  link: [str(1000), false], source: [str(120), false], contactName: [str(120), false], contactPhone: [str(60), false],
  address: [str(300), false], zone: [str(120), false], rooms: [range(0, 50), false], usableArea: [range(0, 10_000), false],
  floor: [intIn(-5, 200), false], floorsTotal: [intIn(0, 200), false], yearBuilt: [intIn(1700, 2100), false], elevator: [bool, false],
  heating: [oneOf(HEATING_KINDS), false], electric: [oneOf(INSTALL_STATES), false], electricYear: [intIn(1900, 2100), false],
  plumbing: [oneOf(INSTALL_STATES), false], plumbingYear: [intIn(1900, 2100), false], windows: [oneOf(['termopan', 'vechi', 'necunoscut']), false],
  seismic: [oneOf(SEISMIC_STATES), false], condition: [oneOf(PROPERTY_CONDITIONS), false], parking: [str(200), false], balcony: [bool, false],
  monthlyCostsRon: [range(0, 1e6), false], askingPriceEur: [range(0, 1e9), false], negotiatedPriceEur: [range(0, 1e9), false],
  rating: [intIn(1, 5), false], nextAction: [str(300), false], nextActionDate: [date, false], nextActionRemind: [bool, false],
  viewing: [list(record({ id: [id, true], text: [str(300), true], done: [bool, false] }), 100), false],
  checks: [strMap(bool, 100), false], log: [list(record({ date: [date, true], text: [str(5000), true] }), 500), false],
  notes: [str(20_000), false], scenarioId: [id, false],
});
const nbQuestion = record({ id: [id, true], category: [oneOf(NEW_BUILD_CATEGORIES), true], title: [str(500), true], why: [str(1000), false] });
const share = range(0, 1);
/** Object whose keys are tranche keys */
const byTranche = (item: Check): Check => (v, p, e) => {
  if (!isObj(v)) { e.push(`${p}: object expected`); return; }
  for (const [k, x] of Object.entries(v)) {
    if (!(TRANCHE_KEYS as readonly string[]).includes(k)) e.push(`${p}.${k}: unknown tranche`);
    else item(x, `${p}.${k}`, e);
  }
};
const newBuilds = record({
  projects: [list(record({
    id: [id, true], name: [str(200), true], status: [oneOf(NEW_BUILD_STATUSES), true], developer: [str(200), false], address: [str(300), false],
    link: [str(1000), false], agentName: [str(120), false], agentContact: [str(200), false], meetingDate: [date, false],
    usableArea: [range(0, 10_000), false], terraceArea: [range(0, 10_000), false], priceNoVatEur: [range(0, 1e9), false],
    vatRate: [share, false], parkingNoVatEur: [range(0, 1e8), false], parkingVatRate: [share, false],
    downTotal: [share, false], reservation: [share, false], preContract: [share, false], intermediate: [share, false], fxMargin: [range(0, 0.2), false],
    trancheDates: [byTranche(date), false], tranchesPaid: [byTranche(bool), false], trancheRemindDays: [intIn(0, 90), false],
    answers: [strMap(record({ status: [oneOf(['open', 'ok', 'flag']), true], answer: [str(10_000), false] }), 300), true],
    docs: [strMap(bool, 50), false], notes: [str(20_000), false], updatedAt: [date, true],
  }), 100), true],
  customQuestions: [list(nbQuestion, 200), false],
  hiddenQuestions: [list(id, 200), false],
});

const goalLink: Check = (v, p, e) => {
  if (!isObj(v)) { e.push(`${p}: object expected`); return; }
  if (v.kind === 'newBuild') record({ kind: [str(16), true], id: [id, true], basis: [oneOf(['beforeHandover', 'down']), true] })(v, p, e);
  else if (v.kind === 'lead') record({ kind: [str(16), true], id: [id, true], pct: [range(0, 1), true] })(v, p, e);
  else e.push(`${p}.kind: one of newBuild, lead`);
};
const goalSourceKey: Check = (v, p, e) => {
  if (typeof v !== 'string' || !/^(portfolio|(acc|asset|inst):.{1,64})$/.test(v)) e.push(`${p}: portfolio, acc:<id>, asset:<id> or inst:<id> expected`);
};
const goal = record({
  id: [id, true], name: [str(160), true], targetEur: [range(0, 1e10), false], targetDate: [date, true],
  priority: [oneOf(GOAL_PRIORITIES), true],
  sources: [list(record({ key: [goalSourceKey, true], share: [range(0, 1), true] }), 100), true],
  link: [goalLink, false], ret: [range(-0.5, 1), false], monthly: [range(0, 1e8), false],
  done: [bool, false], notes: [str(5000), false], createdAt: [date, true],
});

const data = record({
  version: [versionCheck, true], settings: [settings, true], accounts: [list(account, 500), true],
  instruments: [list(instrument, 2000), true], transactions: [list(transaction), true],
  targets: [list(target, 200), true], scenarios: [list(scenario, 200), true],
  prices: [list(pricePoint, 50_000), false], fxRates: [list(fxRate, 50_000), false],
  pensionValues: [list(pensionValue, 5000), false],
  netWorth: [netWorth, false],
  importPresets: [list(importPreset, 50), false],
  calendar: [calendar, false],
  realEstate: [realEstate, false],
  propertyLeads: [list(propertyLead, 1000), false],
  newBuilds: [newBuilds, false],
  goals: [list(goal, 200), false],
  journal: [list(record({
    id: [id, true], date: [date, true], title: [str(200), true], text: [str(10_000), true],
    txIds: [list(id, 50), false], instrumentId: [id, false], review: [str(10_000), false], reviewedOn: [date, false],
  }), 5000), false],
});

const taxParam = record({ value: [num, true], source: [str(500), false], verifiedOn: [date, false], note: [str(1000), false], confirmed: [bool, false] });
const taxParams: Check = (v, p, e) => {
  if (!isObj(v)) { e.push(`${p}: object expected`); return; }
  for (const [k, x] of Object.entries(v)) {
    if (!/^[a-zA-Z0-9_.-]{1,64}$/.test(k)) e.push(`${p}.${k}: bad parameter name`);
    taxParam(x, `${p}.${k}`, e);
  }
};
const taxRules = record({
  version: [versionCheck, true],
  years: [list(record({ year: [num, true], confirmed: [bool, true], params: [taxParams, true] }), 200), true],
  planning: [record({ cassAlertRon: [range(0, 1e9), false] }), false],
});

const ipsSections: Check = (v, p, e) => {
  if (!isObj(v)) { e.push(`${p}: object expected`); return; }
  for (const [k, x] of Object.entries(v)) str(50_000)(x, `${p}.${k}`, e);
};
const ipsRules = record({
  driftAlerts: [bool, false],
  emergencyFund: [record({ months: [range(0, 120), true], monthlyExpenses: [range(0, 1e9), true], accountIds: [list(id, 100), true] }), false],
  contribution: [record({ amount: [range(0, 1e9), true], day: [range(1, 31, true), true], graceDays: [range(0, 31, true), false] }), false],
  reviewMonth: [range(1, 12, true), false],
  taxReturn: [record({ month: [range(1, 12, true), false], day: [range(1, 31, true), false], remindDaysBefore: [range(0, 366, true), false] }), false],
  crash: [record({
    referenceInstrumentId: [id, false],
    rules: [list(record({ id: [id, true], dropPct: [range(0, 1), true], action: [str(1000), false], extraAmount: [range(0, 1e9), false] }), 50), true],
  }), false],
});
const ips = record({
  version: [versionCheck, true],
  versions: [list(record({ date: [date, true], changeNote: [str(1000), false], sections: [ipsSections, true], rules: [ipsRules, false] }), 500), true],
  draft: [record({ savedAt: [str(40), true], sections: [ipsSections, true], rules: [ipsRules, false] }), false],
});

const CHECKS: Record<DocName, Check> = { data, 'tax-rules': taxRules, ips };

export const isDocName = (s: string): s is DocName => (DOC_NAMES as readonly string[]).includes(s);

/** Returns a list of problems (empty = valid). */
export function validateDoc(name: DocName, doc: unknown): string[] {
  const errs: string[] = [];
  (CHECKS[name] ?? anyObj)(doc, name, errs);
  return errs.slice(0, 50);
}

// ─── Year-end snapshots (Phase 7): invest/snapshots/<year>-12-31.json ───

export const MAX_SNAPSHOT_BYTES = 200_000;
const money = range(-1e12, 1e12);
const snapshot = record({
  version: [versionCheck, true],
  year: [range(1990, 2200, true), true],
  date: [date, true],
  createdAt: [str(40), true],
  updatedAt: [str(40), true],
  computed: [record({
    computedAt: [str(40), true],
    portfolioEur: [money, true], portfolioRon: [money, true],
    byAssetClass: [byClass(money), true],
    netWorthEur: [money, true], netWorthRon: [money, true],
    atCost: [range(0, 100_000, true), true],
    missingFx: [list(oneOf(CURRENCIES), 10), true],
  }), true],
  portfolioEur: [money, false],
  netWorthEur: [money, false],
  inflation: [record({ rate: [range(-0.5, 10), true], source: [str(500), false] }), false],
  note: [str(2000), false],
});

/** Problems of a snapshot document for `year` (empty = valid). */
export function validateSnapshot(year: number, doc: unknown): string[] {
  const errs: string[] = [];
  snapshot(doc, 'snapshot', errs);
  if (isObj(doc) && (doc.year !== year || doc.date !== `${year}-12-31`)) errs.push('snapshot: year/date must match the URL');
  return errs.slice(0, 50);
}
