// Work centers (tonnage groups, e.g. T150-180) <- injection machines, from the ERP
// "WorkCenterUpdateRelationships" export: W/C · W/C Res (equipment SKU) · Description ("339 ENGEL").

/** Is this sheet a work-center relationship export? */
export function isWorkCenterSheet(rows) {
  const h = (rows[0] || []).map((x) => String(x).trim().toLowerCase());
  return h.includes('w/c') && h.some((x) => x.startsWith('description'));
}

/** rows -> [{ wc, machine, sku, description }] (machine = its 3-digit number) */
export function parseWorkCenterRows(rows) {
  const h = rows[0].map((x) => String(x).trim().toLowerCase());
  const cWc = h.indexOf('w/c');
  const cRes = h.findIndex((x) => x.startsWith('w/c res'));
  const cDesc = h.findIndex((x) => x.startsWith('description'));
  const out = [];
  for (const r of rows.slice(1)) {
    const wc = String(r[cWc] || '').trim();
    const desc = String(r[cDesc] || '').trim();
    const machine = desc.match(/^\s*(\d{3})(?!\d)/)?.[1];
    if (wc && machine) out.push({ wc, machine, sku: String(r[cRes] || '').trim(), description: desc });
  }
  return out;
}

/** Sort T030-050 < T051-100 < … < TON2K < TON2KW by the first number in the name. */
export function wcOrder(a, b) {
  const n = (s) => Number(String(s).match(/\d+/)?.[0] ?? 1e9) * (/K/i.test(s) ? 1000 : 1);
  return n(a) - n(b) || String(a).localeCompare(String(b));
}
