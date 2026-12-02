import { describe, it, expect } from 'vitest';
import {
  classifyPath, validateEntry, parseExport, planRestore, exportText, backupTarget, stampToIso, isoToStamp, restoreOrder,
  EXPORT_FORMAT, describe as describeFile,
} from './backup';
import { emptyData, emptyIps, emptyTaxRules } from './types';
import { defaultAlertSettings } from './alerts';

const data = () => {
  const d = emptyData();
  d.accounts.push({ id: 'a1', name: 'IBKR', type: 'foreign_broker', currency: 'EUR' } as never);
  return d;
};

describe('classifyPath', () => {
  it('knows every invest/ file and rejects the rest', () => {
    expect(classifyPath('data.json')?.group).toBe('docs');
    expect(classifyPath('alerts.json')?.group).toBe('docs');
    expect(classifyPath('snapshots/2025-12-31.json')?.kind).toBe('snapshot');
    expect(classifyPath('prices/2026.json')?.group).toBe('market');
    expect(classifyPath('history/vwce_1.json')?.group).toBe('market');
    expect(classifyPath('alerts-state.json')?.group).toBe('state');
    expect(classifyPath('monthly.json')?.group).toBe('docs');
    expect(classifyPath('monthly-state.json')?.group).toBe('state');
    expect(classifyPath('backups/data/2026-01-01T00-00-00-000Z.json')).toMatchObject({ group: 'backups', restorable: false });
    for (const bad of ['../data.json', 'people/x.json', 'data.json.bak', 'history/../../x.json', 'snapshots/2025-06-30.json', 'backups/../x']) {
      expect(classifyPath(bad)).toBeNull();
    }
  });
});

describe('validateEntry', () => {
  it('runs the same checks as a normal save', () => {
    expect(validateEntry('data.json', data(), 100)).toEqual([]);
    expect(validateEntry('data.json', { nope: 1 }, 10).length).toBeGreaterThan(0);
    expect(validateEntry('alerts.json', defaultAlertSettings(), 100)).toEqual([]);
    expect(validateEntry('prices/2026.json', { year: 2025, prices: {} }, 10)).toContain('year does not match the file name');
    expect(validateEntry('prices/2026.json', { year: 2026, prices: { x: { '2026-01-02': { close: 'a' } } } }, 10).length).toBe(1);
    expect(validateEntry('fx/2026.json', { year: 2026, rates: { '2026-01-02': { EUR: 5 } } }, 10)).toEqual([]);
    expect(validateEntry('data.json', data(), 6 * 1024 * 1024)).toEqual(['prea mare']);
    expect(validateEntry('evil.json', {}, 2)).toEqual(['fișier necunoscut']);
  });
});

describe('parseExport + planRestore', () => {
  it('rejects files that are not an export', () => {
    expect(parseExport([]).file).toBeNull();
    expect(parseExport({ format: 'x', version: 1, files: {} }).problems[0]).toContain('nu este un export');
    expect(parseExport({ format: EXPORT_FORMAT, version: 2, files: {} }).problems[0]).toContain('Versiune');
  });
  it('previews new / changed / same / invalid, skips backups, never deletes', () => {
    const d = data();
    const files = {
      'data.json': d, 'ips.json': emptyIps(), 'tax-rules.json': { bad: true },
      'snapshots/2025-12-31.json': { nope: 1 }, 'backups/data/2026-01-01T00-00-00-000Z.json': {}, 'zzz.json': {},
    };
    const plan = planRestore(files, { 'data.json': JSON.stringify(emptyData()), 'ips.json': JSON.stringify(emptyIps()), 'alerts.json': '{}' });
    const st = Object.fromEntries(plan.entries.map(e => [e.path, e.status]));
    expect(st).toMatchObject({ 'data.json': 'changed', 'ips.json': 'same', 'tax-rules.json': 'invalid', 'snapshots/2025-12-31.json': 'invalid', 'zzz.json': 'invalid', 'backups/': 'skipped' });
    expect(plan.writes).toEqual(['data.json']);
    expect(plan.unchanged).toBe(1);
    expect(plan.invalid).toBe(3);
    expect(plan.entries.find(e => e.path === 'data.json')).toMatchObject({ now: '0 conturi, 0 instrumente, 0 tranzacții', next: '1 cont, 0 instrumente, 0 tranzacții' });
    expect(planRestore({ 'tax-rules.json': emptyTaxRules() }, {}).entries[0].status).toBe('new');
  });
});

describe('export envelope', () => {
  it('builds valid JSON around raw texts and parses back', () => {
    const text = exportText([['data.json', JSON.stringify(data())], ['ips.json', '{"version":1,"versions":[]}']], ['docs'], '2026-11-28T00:00:00.000Z');
    const back = parseExport(JSON.parse(text));
    expect(back.problems).toEqual([]);
    expect(Object.keys(back.file!.files)).toEqual(['data.json', 'ips.json']);
    expect(back.file!.groups).toEqual(['docs']);
    expect(JSON.parse(exportText([], ['docs', 'market'], 'x')).files).toEqual({});
  });
});

describe('backups', () => {
  it('maps a backup file to the file it restores', () => {
    expect(backupTarget('backups/data/2026-11-28T10-15-00-000Z.json')).toBe('data.json');
    expect(backupTarget('backups/snapshots/2025/2026-01-03T10-15-00-000Z.json')).toBe('snapshots/2025-12-31.json');
    expect(backupTarget('backups/restore/2026-11-28T10-15-00-000Z.json')).toBe('bundle');
    expect(backupTarget('backups/other/x.json')).toBeNull();
    expect(backupTarget('data.json')).toBeNull();
  });
  it('stamps round-trip', () => {
    const iso = '2026-11-28T10:15:00.123Z';
    expect(stampToIso(isoToStamp(iso))).toBe(iso);
    expect(stampToIso('nope')).toBeNull();
  });
  it('writes the main data first', () => {
    expect(restoreOrder(['prices/2026.json', 'snapshots/2025-12-31.json', 'ips.json', 'alerts.json', 'data.json'])).toEqual(
      ['data.json', 'ips.json', 'alerts.json', 'snapshots/2025-12-31.json', 'prices/2026.json']);
  });
  it('describes files in Romanian', () => {
    expect(describeFile('tax-rules.json', { version: 1, years: [{ year: 2026 }, { year: 2025 }] })).toBe('ani: 2025, 2026');
    expect(describeFile('unknown', {})).toBe('');
  });
});
