import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isWorkCenterSheet, parseWorkCenterRows, wcOrder } from '../src/workcenters.js';
import { analyze, machineOf } from '../src/analysis.js';
import { categorize } from '../src/categories.js';

// Same shape as the ERP export (made-up SKUs).
const WC_ROWS = [
  ['W/C', 'W/C Res', 'Pri', 'Effac', 'Line ctrl', 'Description'],
  ['T030-050', 'EIM-T1', '1', '1.000', '0', '222 ENGEL'],
  ['T030-050', 'EIM-T2', '2', '1.000', '0', '223 - ENGEL'],
  ['T150-180', 'EIM-T3', '1', '1.000', '0', '339 FANUC'],
  ['TON2KW', 'EIM-T4', '1', '1.000', '0', '447 ENGEL 2K'],
];

test('parse the work-center export', () => {
  assert.equal(isWorkCenterSheet(WC_ROWS), true);
  assert.equal(isWorkCenterSheet([['קבוצת ציוד', 'ציוד', 'תיאור ציוד', 'מספר ציוד ברביב']]), false);
  assert.deepEqual(parseWorkCenterRows(WC_ROWS).map((w) => `${w.wc}:${w.machine}`), ['T030-050:222', 'T030-050:223', 'T150-180:339', 'TON2KW:447']);
  assert.deepEqual(['TON2KW', 'T150-180', 'T030-050', 'TON2K', 'T051-100'].sort(wcOrder), ['T030-050', 'T051-100', 'T150-180', 'TON2K', 'TON2KW']);
});

test('history per machine, analysis per work center; standalone equipment excluded', () => {
  const now = Date.parse('2026-11-30T00:00:00Z');
  const iso = (h) => new Date(now - h * 3_600_000).toISOString();
  const tk = (machine, category, ago, hours, extra = {}) => ({ machine, category, created_at: iso(ago), closed_at: hours == null ? null : iso(ago - hours), ...extra });
  const tickets = [
    tk('מכונה 222', 'robot', 100, 2, { eq_type: 'robot', eq_number: '222' }),
    tk('מכונה 223', 'hydraulic', 80, 4, { eq_type: 'injection', eq_number: '223' }),
    tk('מכונה 223', 'hydraulic', 40, 6, { eq_type: 'injection', eq_number: '223' }),
    tk('מכונה 339', 'electrical', 20, 1),
    tk('מייבש 705', 'peripheral', 10, 1, { eq_type: 'dryer', eq_number: '705' }), // not a machine
  ];
  const workcenters = parseWorkCenterRows(WC_ROWS);
  assert.equal(machineOf(tickets[4]), null);

  const wc = analyze(tickets, { days: 30, now, level: 'wc', workcenters });
  assert.equal(wc.total.failures, 4, 'dryer excluded');
  const small = wc.machines.find((m) => m.machine === 'T030-050');
  assert.equal(small.failures, 3);
  assert.equal(small.units, 2, 'two machines in the work center');
  assert.equal(small.machinesWithFaults, 2);
  assert.equal(small.downtimeHours, 12);
  assert.equal(small.mttrHours, 4);
  assert.equal(small.mtbfHours, (2 * 720 - 12) / 3);
  assert.deepEqual(small.byCategory, { robot: 1, hydraulic: 2 });
  assert.deepEqual(wc.workCenters.map((w) => [w.name, w.machines]), [['T030-050', 2], ['T150-180', 1], ['TON2KW', 1]]);
  assert.equal(wc.total.mtbfHours, (4 * 720 - 13) / 4, 'fleet MTBF over all 4 machines');

  const m = analyze(tickets, { days: 30, now, level: 'machine', wc: 'T030-050', workcenters });
  assert.deepEqual(m.machines.map((x) => x.machine).sort(), ['מכונה 222', 'מכונה 223']);
  assert.equal(m.machines.find((x) => x.machine === 'מכונה 223').wc, 'T030-050');
});

test('fewer "other": new groups and fallback by equipment', () => {
  assert.equal(categorize('גוף חימום שרוף בצילינדר'), 'heating');
  assert.equal(categorize('אין חומר בהזנה'), 'material');
  assert.equal(categorize('פלאש במוצר'), 'quality');
  assert.equal(categorize('דלת בטיחות לא נסגרת'), 'safety');
  assert.equal(categorize('הוט ראנר לא מחמם'), 'mold', 'hot runner is not a robot runner');
  assert.equal(categorize('מסך שגיאה במכונה'), 'control');
  assert.equal(categorize('לא עובד', { eqType: 'robot' }), 'robot');
  assert.equal(categorize('לא עובד', { eqType: 'dryer' }), 'peripheral');
  assert.equal(categorize('452 תקלה במכונה', { machine: 'מכונה 452' }), 'machine_general');
  assert.equal(categorize('משהו מוזר'), 'other');
});
