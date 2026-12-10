// Maintenance KPIs per machine, fault category and handler.
//   MTTR = average time from report to close, over tickets closed (hours).
//   Downtime = time each ticket in the period was open (open tickets count until now).
//   MTBF = (period length − downtime) / number of failures, per machine.
//          Assumes the machine was meant to run the whole period (24/7); no production calendar.
import { CATEGORY_LABEL, NON_METRIC_CATEGORIES } from './categories.js';
import { TYPES as EQ_TYPES, equipmentLabel } from './equipment.js';
import { wcOrder } from './workcenters.js';

const H = 3_600_000;
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

export function handlerOf(t) {
  return t.assignee || t.closed_by || '';
}

// Hours covered by the tickets' open intervals, counting overlapping time once.
export function unionHours(list, nowMs) {
  const iv = list
    .map((t) => [Date.parse(t.created_at), t.closed_at ? Date.parse(t.closed_at) : nowMs])
    .sort((a, b) => a[0] - b[0]);
  let total = 0, start = null, end = null;
  for (const [a, b] of iv) {
    if (start === null || a > end) {
      if (start !== null) total += end - start;
      start = a; end = b;
    } else end = Math.max(end, b);
  }
  if (start !== null) total += end - start;
  return total / H;
}

function summarize(list, nowMs) {
  const repairs = list.filter((t) => t.closed_at).map((t) => (Date.parse(t.closed_at) - Date.parse(t.created_at)) / H);
  const downtime = list.reduce((s, t) => s + ((t.closed_at ? Date.parse(t.closed_at) : nowMs) - Date.parse(t.created_at)) / H, 0);
  return {
    failures: list.length,
    open: list.filter((t) => !t.closed_at).length,
    closed: repairs.length,
    mttrHours: avg(repairs),
    downtimeHours: downtime,
  };
}

/** The injection machine a ticket belongs to (its 3-digit number), or null for standalone equipment. */
export function machineOf(t) {
  return t.machine?.match(/מכונה\s*(\d{3})/)?.[1] || (['injection', 'robot'].includes(t.eq_type) && /^\d{3}$/.test(t.eq_number) ? t.eq_number : null);
}

/**
 * level: 'equipment' – every ticket, one row per piece of equipment (main page)
 *        'machine'   – injection machines only, one row per machine
 *        'wc'        – injection machines only, one row per work center (tonnage group)
 * workcenters: [{ machine, wc, sku, description }] from the ERP export.
 */
export function analyze(tickets, { days = 30, now = Date.now(), category = '', eqType = '', level = 'equipment', wc = '', workcenters = [] } = {}) {
  const periodHours = days * 24;
  const since = now - days * 24 * H;
  const wcOf = new Map(workcenters.map((w) => [w.machine, w.wc]));
  const machineInfo = new Map(workcenters.map((w) => [w.machine, w]));
  const machinesInWc = new Map();
  for (const w of workcenters) machinesInWc.set(w.wc, (machinesInWc.get(w.wc) || 0) + 1);
  const machineLevel = level === 'machine' || level === 'wc';

  const rows = tickets.filter((t) => {
    if (Date.parse(t.created_at) < since) return false;
    if (NON_METRIC_CATEGORIES.includes(t.category)) return false; // e.g. Matics – handled, never measured
    if (category && t.category !== category) return false;
    if (!machineLevel) return !eqType || (t.eq_type || '') === eqType;
    const m = machineOf(t);
    if (!m) return false;
    return !wc || (wcOf.get(m) || 'ללא מרכז עבודה') === wc;
  });

  const group = (keyFn) => {
    const m = new Map();
    for (const t of rows) {
      const k = keyFn(t);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(t);
    }
    return m;
  };

  const keyFn =
    level === 'wc' ? (t) => wcOf.get(machineOf(t)) || 'ללא מרכז עבודה'
    : level === 'machine' ? (t) => `מכונה ${machineOf(t)}`
    : (t) => equipmentLabel(t) || 'ללא ציוד';

  const machines = [...group(keyFn)].map(([name, list]) => {
    const s = summarize(list, now);
    // Downtime: per machine (two open tickets on one machine count once), summed over the group.
    if (machineLevel) {
      const perMachine = new Map();
      for (const t of list) {
        const m = machineOf(t);
        if (!perMachine.has(m)) perMachine.set(m, []);
        perMachine.get(m).push(t);
      }
      s.downtimeHours = [...perMachine.values()].reduce((a, l) => a + unionHours(l, now), 0);
      s.machinesWithFaults = perMachine.size;
    } else {
      s.downtimeHours = unionHours(list, now);
    }
    const units = level === 'wc' ? Math.max(machinesInWc.get(name) || 0, s.machinesWithFaults || 1) : 1;
    const byCategory = {};
    for (const t of list) byCategory[t.category || 'other'] = (byCategory[t.category || 'other'] || 0) + 1;
    const topCat = Object.entries(byCategory).sort((a, b) => b[1] - a[1])[0]?.[0] || 'other';
    const no = level === 'machine' ? name.match(/\d{3}/)?.[0] : null;
    const info = no ? machineInfo.get(no) : null;
    return {
      machine: name,
      ...s,
      units,
      mtbfHours: s.failures ? Math.max(0, units * periodHours - s.downtimeHours) / s.failures : null,
      topCategory: CATEGORY_LABEL[topCat] || 'אחר',
      byCategory,
      wc: no ? wcOf.get(no) || '' : level === 'wc' ? name : '',
      eqType: list[0].eq_type || '',
      sku: info?.sku || list.find((t) => t.eq_sku)?.eq_sku || '',
      description: info?.description || list.find((t) => t.eq_desc)?.eq_desc || '',
      lastFailure: list.reduce((a, t) => (t.created_at > a ? t.created_at : a), ''),
    };
  });
  if (level === 'wc') machines.sort((a, b) => wcOrder(a.machine, b.machine));
  else machines.sort((a, b) => b.failures - a.failures || b.downtimeHours - a.downtimeHours);

  const categories = [...group((t) => t.category || 'other')]
    .map(([key, list]) => ({ key, label: CATEGORY_LABEL[key] || 'אחר', ...summarize(list, now) }))
    .sort((a, b) => b.failures - a.failures);

  const eqTypes = [...group((t) => t.eq_type || '')]
    .map(([key, list]) => ({ key, label: EQ_TYPES[key] || 'לא זוהה ציוד', ...summarize(list, now) }))
    .sort((a, b) => b.failures - a.failures);

  const handlers = [...group((t) => handlerOf(t) || 'לא ידוע')]
    .map(([name, list]) => ({ name, ...summarize(list.filter((t) => t.closed_at), now) }))
    .filter((h) => h.closed > 0)
    .sort((a, b) => b.closed - a.closed);

  const total = summarize(rows, now);
  total.downtimeHours = machines.reduce((a, m) => a + m.downtimeHours, 0);
  let mtbf;
  if (machineLevel && workcenters.length && !wc) {
    // Fleet MTBF: all machines in the work-center list run the whole period.
    mtbf = total.failures ? Math.max(0, workcenters.length * periodHours - total.downtimeHours) / total.failures : null;
  } else {
    mtbf = avg(machines.map((m) => m.mtbfHours).filter((x) => x != null));
  }
  return {
    days,
    level,
    category,
    eqType,
    wc,
    workCenters: [...machinesInWc.keys()].sort(wcOrder).map((name) => ({ name, machines: machinesInWc.get(name) })),
    total: { ...total, machines: machines.length, mtbfHours: mtbf },
    machines,
    categories,
    eqTypes,
    handlers,
  };
}
