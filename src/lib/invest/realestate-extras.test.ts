// Wave 3 item 8 (real-estate extras). Invented data only.
import { describe, it, expect } from 'vitest';
import {
  VIEWING_CHECKS, viewingItems, viewingProgress, zoneStats, NO_ZONE, newBuildTranches, upcomingTranches, realEstateReminders,
} from './leads';
import { sniffType, cleanFileName, filesFromListing, newFileId, fileKey, thumbKey, FILE_ID, fmtBytes } from './lead-files';
import { planAlerts, defaultAlertSettings, emptyAlertState } from './alerts';
import { validateDoc } from './validate';
import { emptyData, type PropertyLead, type NewBuildProject } from './types';

const lead = (o: Partial<PropertyLead> = {}): PropertyLead => ({
  id: 'l1', title: 'Test 2 camere', status: 'nou', createdAt: '2026-12-01', updatedAt: '2026-12-01', ...o,
});
const project = (o: Partial<NewBuildProject> = {}): NewBuildProject => ({
  id: 'p1', name: 'Ansamblu Test', status: 'analiza', answers: {}, updatedAt: '2026-12-01',
  priceNoVatEur: 100_000, vatRate: 0.2, reservation: 0.01, preContract: 0.05, ...o,
});

describe('viewing checklist', () => {
  it('uses the built-in list until the lead has its own', () => {
    const l = lead();
    expect(viewingItems(l)).toHaveLength(VIEWING_CHECKS.length);
    expect(viewingItems(l).every(i => !i.done)).toBe(true);
    // the default is copied, not shared
    viewingItems(l)[0].done = true;
    expect(viewingItems(l)[0].done).toBeUndefined();
    const own = lead({ viewing: [{ id: 'a', text: 'Balcon', done: true }, { id: 'b', text: 'Boxa' }] });
    expect(viewingProgress(own)).toEqual({ done: 1, total: 2 });
  });
  it('default items have unique ids', () => {
    expect(new Set(VIEWING_CHECKS.map(c => c.id)).size).toBe(VIEWING_CHECKS.length);
  });
});

describe('€/m² per zone', () => {
  const leads = [
    lead({ id: 'a', zone: 'Zona Nord', usableArea: 50, askingPriceEur: 100_000, negotiatedPriceEur: 95_000 }),
    lead({ id: 'b', zone: ' zona  nord ', usableArea: 40, askingPriceEur: 100_000 }),
    lead({ id: 'c', zone: 'Zona Nord', usableArea: 100, askingPriceEur: 150_000, status: 'respins' }),
    lead({ id: 'd', zone: 'Sud', usableArea: 60, askingPriceEur: 90_000 }),
    lead({ id: 'e', usableArea: 50, askingPriceEur: 50_000 }),
    lead({ id: 'f', zone: 'Sud', askingPriceEur: 90_000 }), // no area: ignored
    lead({ id: 'g', zone: 'Est', usableArea: 50 }), // no price: ignored
  ];
  it('groups case/space-insensitively with average and median', () => {
    const s = zoneStats(leads);
    expect(s.map(z => z.zone)).toEqual(['Zona Nord', 'Sud', NO_ZONE]);
    const nord = s[0];
    expect(nord.leads).toBe(3);
    // asking: 2000, 2500, 1500
    expect(nord.asking).toMatchObject({ count: 3, median: 2000, min: 1500, max: 2500 });
    expect(nord.asking!.avg).toBeCloseTo(2000);
    expect(nord.negotiated).toMatchObject({ count: 1, median: 1900 });
    expect(s[1].negotiated).toBeNull();
  });
  it('even count median and active-only filter', () => {
    const s = zoneStats(leads, { activeOnly: true });
    expect(s[0].asking).toMatchObject({ count: 2, median: 2250 });
  });
});

describe('new-build tranches', () => {
  it('amounts from the offer, handover gets the rest', () => {
    const t = newBuildTranches(project({ trancheDates: { reservation: '2027-01-10', handover: '2028-06-01' } }));
    expect(t.map(x => x.key)).toEqual(['reservation', 'preContract', 'handover']);
    expect(t[0].amount).toBeCloseTo(1200); // 120 000 with VAT × 1 %
    expect(t[1].amount).toBeCloseTo(6000);
    expect(t[2].amount).toBeCloseTo(112_800);
    expect(t[2].pct).toBeCloseTo(0.94);
    expect(t[0].date).toBe('2027-01-10');
  });
  it('an intermediate tranche with only a date is listed, without amount', () => {
    const t = newBuildTranches(project({ trancheDates: { intermediate: '2027-06-01' } }));
    expect(t.find(x => x.key === 'intermediate')).toMatchObject({ amount: null, pct: null });
  });
  it('upcoming: unpaid and dated, rejected projects left out, sorted', () => {
    const ps = [
      project({ id: 'p1', name: 'B', trancheDates: { reservation: '2026-12-10', preContract: '2027-02-01' }, tranchesPaid: { reservation: true } }),
      project({ id: 'p2', name: 'A', trancheDates: { reservation: '2026-12-15' } }),
      project({ id: 'p3', name: 'C', status: 'respins', trancheDates: { reservation: '2026-12-20' } }),
    ];
    const u = upcomingTranches(ps, '2026-12-21');
    expect(u.map(x => `${x.projectName}:${x.key}`)).toEqual(['A:reservation', 'B:preContract']);
    expect(u[0].daysLeft).toBe(-6);
  });
});

describe('reminders through the alerts planner', () => {
  const data = {
    propertyLeads: [
      lead({ id: 'l1', nextAction: 'Vizionare 18:00', nextActionDate: '2026-12-22', nextActionRemind: true }),
      lead({ id: 'l2', nextActionDate: '2026-12-22' }), // not opted in
      lead({ id: 'l3', nextActionDate: '2026-12-22', nextActionRemind: true, status: 'respins' }),
      lead({ id: 'l4', nextActionDate: '2026-11-01', nextActionRemind: true }), // long past
    ],
    newBuilds: { projects: [project({ trancheDates: { preContract: '2026-12-29' }, trancheRemindDays: 5 })] },
  };
  const base = { now: '2026-12-21T18:00:00Z', settings: { ...defaultAlertSettings(), emailEnabled: true }, instruments: [], ips: null, pageUrl: 'https://x/', leadsUrl: 'https://x/lead-uri/', newBuildUrl: 'https://x/bloc-nou/' };

  it('collects only opted-in, open items', () => {
    const r = realEstateReminders(data, '2026-12-21');
    expect(r.map(x => x.key)).toEqual(['lead|l1|2026-12-22', 'tranche|p1|preContract|2026-12-29']);
  });

  it('sends each once, in its window; amounts only when allowed', () => {
    const d1 = planAlerts({ ...base, today: '2026-12-21', state: emptyAlertState(), realEstate: realEstateReminders(data, '2026-12-21') });
    expect(d1.items).toEqual([]);
    const d2 = planAlerts({ ...base, today: '2026-12-22', state: d1.state, realEstate: realEstateReminders(data, '2026-12-22') });
    expect(d2.items.map(i => i.kind)).toEqual(['realestate']);
    expect(d2.items[0].line).toContain('Vizionare 18:00');
    expect(d2.items[0].line).toContain('azi');
    expect(d2.subject).toContain('imobiliare');
    const d3 = planAlerts({ ...base, today: '2026-12-24', state: d2.state, realEstate: realEstateReminders(data, '2026-12-24') });
    expect(d3.items).toHaveLength(1);
    expect(d3.items[0].line).toContain('peste 5 zile');
    expect(d3.items[0].line).not.toContain('Suma');
    const d4 = planAlerts({ ...base, today: '2026-12-25', state: d3.state, realEstate: realEstateReminders(data, '2026-12-25') });
    expect(d4.items).toEqual([]);
    const withAmounts = planAlerts({ ...base, settings: { ...base.settings, includeAmounts: true }, today: '2026-12-24', state: emptyAlertState(), realEstate: realEstateReminders(data, '2026-12-24') });
    expect(withAmounts.items.some(i => i.line.includes('Suma: 6000 EUR') || i.line.includes('Suma: 6.000 EUR'))).toBe(true);
  });

  it('a missed cron day still sends the lead reminder; a new date re-arms it', () => {
    const late = planAlerts({ ...base, today: '2026-12-24', state: emptyAlertState(), realEstate: realEstateReminders(data, '2026-12-24') });
    expect(late.items.some(i => i.line.includes('acum 2 zile'))).toBe(true);
    const moved = { ...data, propertyLeads: [lead({ id: 'l1', nextActionDate: '2026-12-30', nextActionRemind: true })] };
    const again = planAlerts({ ...base, today: '2026-12-30', state: late.state, realEstate: realEstateReminders(moved, '2026-12-30') });
    expect(again.items).toHaveLength(1);
  });
});

describe('lead files', () => {
  const bytes = (...xs: (number | string)[]) => {
    const out: number[] = [];
    for (const x of xs) if (typeof x === 'number') out.push(x); else for (const c of x) out.push(c.charCodeAt(0));
    while (out.length < 16) out.push(0);
    return new Uint8Array(out);
  };
  it('sniffs the allowed types from the first bytes', () => {
    expect(sniffType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg');
    expect(sniffType(bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a))).toBe('image/png');
    expect(sniffType(bytes('RIFF', 0, 0, 0, 0, 'WEBP'))).toBe('image/webp');
    expect(sniffType(bytes('%PDF-1.7'))).toBe('application/pdf');
    expect(sniffType(bytes(0, 0, 0, 0x18, 'ftypheic'))).toBe('image/heic');
    expect(sniffType(bytes('<html>'))).toBeNull();
    expect(sniffType(bytes('GIF89a'))).toBeNull();
    expect(sniffType(bytes(0, 0, 0, 0x18, 'ftypisom'))).toBeNull(); // mp4
  });
  it('cleans names', () => {
    expect(cleanFileName('C:\\poze\\living.jpg')).toBe('living.jpg');
    expect(cleanFileName('a<b>"c".pdf')).toBe('a_b__c_.pdf');
    expect(cleanFileName('   ')).toBe('fisier');
    const long = cleanFileName(`${'x'.repeat(200)}.jpeg`);
    expect(long).toHaveLength(120);
    expect(long.endsWith('.jpeg')).toBe(true);
  });
  it('ids and keys', () => {
    const id = newFileId(1_700_000_000_000, () => 0.5);
    expect(FILE_ID.test(id)).toBe(true);
    expect(fileKey('l1', id)).toBe(`invest/leads/l1/${id}`);
    expect(thumbKey('l1', id)).toBe(`invest/leads/l1/${id}.thumb`);
  });
  it('lists files with their thumbnails, newest first, ignoring stray keys', () => {
    const list = filesFromListing('l1', [
      { key: 'invest/leads/l1/fabc1234', size: 10, uploaded: '2026-12-01T10:00:00Z', customMetadata: { name: 'a.jpg', type: 'image/jpeg' } },
      { key: 'invest/leads/l1/fabc1234.thumb', size: 2, uploaded: '2026-12-01T10:00:01Z' },
      { key: 'invest/leads/l1/fdef5678', size: 20, uploaded: '2026-12-02T10:00:00Z', customMetadata: { name: 'b.pdf', type: 'application/pdf' } },
      { key: 'invest/leads/l1/other.txt', size: 1, uploaded: '2026-12-03T10:00:00Z', customMetadata: { name: 'x', type: 'text/plain' } },
      { key: 'invest/leads/l1/fbad9999', size: 1, uploaded: '2026-12-03T10:00:00Z', customMetadata: { name: 'x', type: 'text/html' } },
    ]);
    expect(list.map(f => [f.id, f.thumb])).toEqual([['fdef5678', false], ['fabc1234', true]]);
  });
  it('formats sizes', () => {
    expect(fmtBytes(500)).toBe('500 B');
    expect(fmtBytes(2048)).toBe('2 KB');
    expect(fmtBytes(3.5 * 1024 * 1024)).toBe('3,5 MB');
  });
});

describe('validator', () => {
  it('accepts the new fields and rejects bad ones', () => {
    const d = emptyData();
    d.propertyLeads = [lead({ nextActionRemind: true, viewing: [{ id: 'v1', text: 'Balcon', done: true }] })];
    d.newBuilds = { projects: [project({ trancheDates: { reservation: '2027-01-01' }, tranchesPaid: { reservation: true }, trancheRemindDays: 7 })] };
    expect(validateDoc('data', d)).toEqual([]);
    const bad = structuredClone(d);
    (bad.newBuilds!.projects[0] as unknown as Record<string, unknown>).trancheDates = { other: '2027-01-01' };
    bad.newBuilds!.projects[0].trancheRemindDays = 200;
    (bad.propertyLeads![0].viewing![0] as unknown as Record<string, unknown>).done = 'da';
    const p = validateDoc('data', bad);
    expect(p.some(x => x.includes('unknown tranche'))).toBe(true);
    expect(p.some(x => x.includes('trancheRemindDays'))).toBe(true);
    expect(p.some(x => x.includes('viewing[0].done'))).toBe(true);
  });
});
