// Invented data only.
import { describe, it, expect } from 'vitest';
import {
  pricePerSqm, discountPct, leadFlags, sortLeads, leadMatches, leadsCsv,
  activeQuestions, projectProgress, newBuildCalc, projectReport, NEW_BUILD_QUESTIONS,
} from './leads';
import { validateDoc } from './validate';
import { emptyData, type PropertyLead, type NewBuildProject } from './types';

const lead = (o: Partial<PropertyLead> = {}): PropertyLead => ({
  id: 'l1', title: '2 camere test', status: 'nou', createdAt: '2026-12-01', updatedAt: '2026-12-01', ...o,
});

describe('leads', () => {
  it('price per m² and discount', () => {
    expect(pricePerSqm(100_000, 50)).toBe(2000);
    expect(pricePerSqm(100_000, 0)).toBeNull();
    expect(discountPct(100_000, 95_000)).toBeCloseTo(0.05);
    expect(discountPct(undefined, 95_000)).toBeNull();
  });

  it('flags only what the typed data supports', () => {
    expect(leadFlags(lead(), '2026-12-09')).toEqual([]);
    const f = leadFlags(lead({ yearBuilt: 1970, floor: 4, floorsTotal: 4, elevator: false, nextActionDate: '2026-12-01' }), '2026-12-09');
    expect(f.some(x => x.includes('1977'))).toBe(true);
    expect(f.some(x => x.includes('electrică'))).toBe(true); // built before 1990, state unknown
    expect(f.some(x => x.includes('fără lift'))).toBe(true);
    expect(f.some(x => x.includes('Ultimul etaj'))).toBe(true);
    expect(f.some(x => x.includes('programat'))).toBe(true);
    const renovated = leadFlags(lead({ yearBuilt: 1985, electric: 'schimbata', plumbing: 'schimbata', seismic: 'fara' }), '2026-12-09');
    expect(renovated).toEqual([]);
  });

  it('sorts and searches', () => {
    const a = lead({ id: 'a', askingPriceEur: 120_000, usableArea: 60, rating: 3, updatedAt: '2026-12-02' });
    const b = lead({ id: 'b', askingPriceEur: 100_000, negotiatedPriceEur: 90_000, usableArea: 40, rating: 5, zone: 'Tineretului' });
    expect(sortLeads([a, b], 'price').map(l => l.id)).toEqual(['b', 'a']);
    expect(sortLeads([a, b], 'sqm').map(l => l.id)).toEqual(['a', 'b']); // 2000 vs 2250
    expect(sortLeads([a, b], 'rating').map(l => l.id)).toEqual(['b', 'a']);
    expect(leadMatches(b, 'tiner')).toBe(true);
    expect(leadMatches(a, 'tiner')).toBe(false);
  });

  it('exports CSV and validates', () => {
    const l = lead({ askingPriceEur: 100_000, usableArea: 50, electric: 'schimbata', log: [{ date: '2026-12-02', text: 'sunat; revine' }], checks: { acte: true } });
    expect(leadsCsv([l])).toContain('2 camere test;Nou');
    expect(validateDoc('data', { ...emptyData(), propertyLeads: [l] })).toEqual([]);
    expect(validateDoc('data', { ...emptyData(), propertyLeads: [{ ...l, status: 'x' }] }).length).toBeGreaterThan(0);
  });
});

const project = (o: Partial<NewBuildProject> = {}): NewBuildProject => ({
  id: 'p1', name: 'Proiect test', status: 'programat', answers: {}, updatedAt: '2026-12-09', ...o,
});

describe('new builds', () => {
  it('question list: hide and add own', () => {
    expect(activeQuestions(undefined).length).toBe(NEW_BUILD_QUESTIONS.length);
    const qs = activeQuestions({ projects: [], hiddenQuestions: ['j1'], customQuestions: [{ id: 'c1', category: 'altele', title: 'Întrebarea mea' }] });
    expect(qs.some(q => q.id === 'j1')).toBe(false);
    expect(qs.at(-1)!.id).toBe('c1');
  });

  it('progress counts answers, flags and documents', () => {
    const p = project({ answers: { j1: { status: 'ok' }, j2: { status: 'flag', answer: 'ipotecă fără acord' }, j3: { status: 'open' } }, docs: { d1: true } });
    expect(projectProgress(p, NEW_BUILD_QUESTIONS)).toMatchObject({ answered: 2, flags: 1, docs: 1, docsTotal: 5 });
  });

  it('price with VAT, € / m² and money exposed before handover', () => {
    const c = newBuildCalc(project({ usableArea: 50, terraceArea: 10, priceNoVatEur: 100_000, vatRate: 0.21, parkingNoVatEur: 10_000, downTotal: 0.2, reservation: 0.01, preContract: 0.05, fxMargin: 0.015 }));
    expect(c.aptWithVat).toBeCloseTo(121_000);
    expect(c.total).toBeCloseTo(133_100);
    expect(c.sqmWithVat).toBeCloseTo(2420);
    expect(c.sqmTotalWithVat).toBeCloseTo(121_000 / 60);
    expect(c.beforeHandover).toBeCloseTo(133_100 * 0.06);
    expect(c.downAtHandover).toBeCloseTo(133_100 * 0.14);
    expect(c.tranchesTooHigh).toBe(false);
    expect(c.fxLoss).toBeCloseTo(1996.5);
    expect(newBuildCalc(project({ priceNoVatEur: 1, downTotal: 0.05, reservation: 0.03, preContract: 0.05 })).tranchesTooHigh).toBe(true);
  });

  it('report text and validation', () => {
    const p = project({ priceNoVatEur: 100_000, answers: { j2: { status: 'flag', answer: 'ipotecă' } }, notes: 'agent ok' });
    const r = projectReport(p, NEW_BUILD_QUESTIONS, n => `${Math.round(n)} €`);
    expect(r).toContain('🚩 Semnale');
    expect(r).toContain('ipotecă');
    expect(validateDoc('data', { ...emptyData(), newBuilds: { projects: [p], hiddenQuestions: ['j1'] } })).toEqual([]);
  });
});
