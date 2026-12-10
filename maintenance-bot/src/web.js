import express from 'express';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { STATUS_HE } from './db.js';
import { formatDuration } from './agent.js';
import { analyze, handlerOf, machineOf } from './analysis.js';
import { ALL_CATEGORIES, CATEGORY_LABEL } from './categories.js';
import { TYPES as EQ_TYPES, parseEquipmentRows, equipmentLabel } from './equipment.js';
import { readXlsxRows } from './xlsx.js';
import { F_CATEGORIES, F_OTHER, F_CATEGORY_LABEL, F_STATUS_HE, F_PRIORITY_HE, fLabel } from './facility.js';
import { isWorkCenterSheet, parseWorkCenterRows } from './workcenters.js';

const here = path.dirname(fileURLToPath(import.meta.url));

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function createWeb({ store, config, wa, getGroupId, setGroupId, logger = console }) {
  const app = express();
  app.use(express.json());

  // Basic auth on everything except the health check.
  app.use((req, res, next) => {
    if (req.path === '/health') return next();
    if (!config.dashboardPass) return res.status(500).send('DASHBOARD_PASS is not set');
    const [scheme, encoded] = (req.headers.authorization || '').split(' ');
    if (scheme === 'Basic' && encoded) {
      const [user, ...rest] = Buffer.from(encoded, 'base64').toString().split(':');
      const pass = rest.join(':');
      const users = [[config.dashboardUser, config.dashboardPass], ...config.dashboardUsers];
      // Check every entry (no early exit) to keep timing uniform.
      const ok = users.reduce((acc, [u, p]) => (safeEqual(user, u) & safeEqual(pass, p)) | acc, 0);
      if (ok) {
        req.who = `לוח בקרה (${user})`; // shown in the ticket history
        return next();
      }
    }
    res.set('WWW-Authenticate', 'Basic realm="maintenance"').status(401).send('Authentication required');
  });

  app.get('/health', (_req, res) => res.json({ ok: true }));
  app.use(express.static(path.join(here, '..', 'public')));
  app.use('/media', express.static(wa.mediaDir, { fallthrough: false }));

  app.get('/api/status', (_req, res) => {
    res.json({ connected: wa.state.connected, needsQr: !!wa.state.qrDataUrl, pairingCode: wa.state.pairingCode, morningReport: config.morningReport, lastMorningReport: store.getSetting('morning_report_at'), me: wa.state.me?.id || null, groupId: getGroupId() });
  });

  app.get('/api/qr', (_req, res) => res.json({ qr: wa.state.qrDataUrl }));

  app.get('/api/groups', async (_req, res) => {
    try {
      res.json(await wa.listGroups());
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post('/api/group', (req, res) => {
    const id = String(req.body?.id || '');
    if (!id.endsWith('@g.us')) return res.status(400).json({ error: 'invalid group id' });
    setGroupId(id);
    res.json({ ok: true });
  });

  // Every open ticket carries its handling priority ("order", 1 = first) in every tab.
  const withOrder = (rows) => {
    const orderOf = new Map(store.openTickets().map((t) => [t.id, t.order]));
    return rows.map((t) => ({ ...t, order: orderOf.get(t.id) ?? null }));
  };
  app.get('/api/tickets', (req, res) => res.json(withOrder(store.listTickets({ status: req.query.status }))));

  app.get('/api/tickets/:id', (req, res) => {
    const t = store.getTicket(req.params.id);
    if (!t) return res.status(404).json({ error: 'not found' });
    res.json({ ...withOrder([t])[0], events: store.events(t.id) });
  });

  app.patch('/api/tickets/:id', async (req, res) => {
    const before = store.getTicket(req.params.id);
    if (!before) return res.status(404).json({ error: 'not found' });
    const { title, machine, priority, status, assignee, category, announce, eq_type, eq_number, rank } = req.body || {};
    let t = store.updateTicket(before.id, { title, machine, priority, status, assignee, category }, req.who);
    if (rank !== undefined && (rank === null || rank === '' ? before.rank != null : Number(rank) !== before.rank)) {
      t = store.setRank(before.id, rank === '' ? null : rank, req.who);
    }
    if (eq_type !== undefined && (eq_type !== before.eq_type || String(eq_number ?? '') !== before.eq_number)) {
      store.setTicketEquipment(before.id, eq_type, eq_number);
      store.addEvent(before.id, 'change', req.who, `ציוד: ${equipmentLabel({ eq_type, eq_number }) || '—'}`);
      t = store.getTicket(before.id);
    }
    const groupId = getGroupId();
    if (config.groupFeedback === 'messages' && announce !== false && groupId && status && status !== before.status) {
      const msg =
        status === 'closed'
          ? `✅ קריאה #${t.id} נסגרה מלוח הבקרה · זמן טיפול: ${formatDuration(Date.parse(t.closed_at) - Date.parse(t.created_at))}`
          : `🔧 קריאה #${t.id} → ${STATUS_HE[t.status]}${t.assignee ? ` · ${t.assignee}` : ''}`;
      try {
        const sentId = await wa.sendText(groupId, msg);
        store.linkMessage(sentId, t.id);
      } catch (e) {
        logger.warn('[web] could not announce to group:', e.message);
      }
    }
    res.json(t);
  });

  app.post('/api/tickets', (req, res) => {
    const { title, machine, priority, assignee } = req.body || {};
    if (!title) return res.status(400).json({ error: 'title required' });
    res.json(store.createTicket({ title, machine, priority, assignee, reporter: req.who }));
  });

  app.delete('/api/tickets/:id', (req, res) => {
    const t = store.deleteTicket(req.params.id, req.who, String(req.body?.reason || ''));
    if (!t) return res.status(404).json({ error: 'not found' });
    res.json(t);
  });

  app.post('/api/tickets/:id/restore', (req, res) => {
    const t = store.restoreTicket(req.params.id, req.who);
    if (!t) return res.status(404).json({ error: 'not found' });
    res.json(t);
  });

  app.post('/api/tickets/:id/notes', (req, res) => {
    const t = store.getTicket(req.params.id);
    if (!t || !req.body?.text) return res.status(400).json({ error: 'bad request' });
    store.addEvent(t.id, 'note', req.who, String(req.body.text));
    res.json({ ok: true });
  });

  app.get('/api/unrecognized', (req, res) => res.json(store.listUnrecognized({ lang: req.query.lang })));

  // CSV for Excel (UTF-8 BOM so Hebrew/Russian display correctly).
  app.get('/export/unrecognized.csv', (req, res) => {
    const rows = store.listUnrecognized({ lang: req.query.lang, limit: 100000 });
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csv = ['תאריך,שולח,שפה,תמונה,הודעה', ...rows.map((r) => [r.created_at.slice(0, 16).replace('T', ' '), r.sender, r.lang, r.has_media ? 'כן' : '', r.text].map(q).join(','))].join('\r\n');
    res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="unrecognized.csv"').send('\uFEFF' + csv);
  });

  // ---- equipment list ----
  app.get('/api/equipment', (_req, res) => {
    const items = store.listEquipment();
    const counts = Object.fromEntries(Object.keys(EQ_TYPES).map((k) => [k, items.filter((i) => i.type === k).length]));
    res.json({
      importedAt: store.getSetting('equipment_imported_at'),
      types: EQ_TYPES,
      counts,
      items,
      workcenters: store.listWorkCenters(),
      workcentersImportedAt: store.getSetting('workcenters_imported_at'),
    });
  });

  // Upload the factory equipment report (.xlsx, or .csv) – replaces the list.
  app.post('/api/equipment/import', express.raw({ type: () => true, limit: '20mb' }), (req, res) => {
    try {
      const buf = req.body;
      if (!buf?.length) return res.status(400).json({ error: 'empty file' });
      const rows =
        buf[0] === 0x50 && buf[1] === 0x4b // "PK" = zip = xlsx
          ? readXlsxRows(buf)
          : buf.toString('utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean).map((l) => l.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.replace(/^"|"$/g, '').replace(/""/g, '"').trim()));
      // The same upload takes the work-center relationship export (W/C · W/C Res · Description).
      if (isWorkCenterSheet(rows)) {
        const wcs = parseWorkCenterRows(rows);
        if (!wcs.length) return res.status(400).json({ error: 'no machines recognised in the work-center file' });
        store.replaceWorkCenters(wcs);
        return res.json({ ok: true, kind: 'workcenters', imported: wcs.length, workCenters: new Set(wcs.map((w) => w.wc)).size });
      }
      const items = parseEquipmentRows(rows);
      if (!items.length) return res.status(400).json({ error: 'no equipment rows recognised – expected columns: קבוצת ציוד, ציוד, תיאור ציוד, מספר ציוד' });
      store.replaceEquipment(items);
      res.json({ ok: true, kind: 'equipment', imported: items.length });
    } catch (e) {
      logger.error('[web] equipment import failed', e);
      res.status(400).json({ error: e.message });
    }
  });

  // ---- general (non-machine) faults – a separate tracker ----
  const F = store.facility;
  app.get('/api/facility', (req, res) => res.json(F.list({ status: req.query.status })));
  app.get('/api/facility/meta', (_req, res) =>
    res.json({ categories: [...F_CATEGORIES, F_OTHER].map(({ key, label }) => ({ key, label })), statuses: F_STATUS_HE, priorities: F_PRIORITY_HE })
  );
  app.get('/api/facility/stats', (req, res) => res.json(F.stats(Number(req.query.days) || 30)));
  app.get('/api/facility/:id', (req, res) => {
    const t = F.get(req.params.id);
    if (!t) return res.status(404).json({ error: 'not found' });
    res.json({ ...t, events: F.events(t.id) });
  });
  app.post('/api/facility', (req, res) => {
    const { title, location, category, priority, assignee } = req.body || {};
    if (!title) return res.status(400).json({ error: 'title required' });
    const t = F.create({ title, location, category, priority, reporter: req.who });
    if (assignee) F.update(t.id, { assignee }, req.who);
    res.json(F.get(t.id));
  });
  app.patch('/api/facility/:id', (req, res) => {
    if (!F.get(req.params.id)) return res.status(404).json({ error: 'not found' });
    const { title, location, category, priority, status, assignee } = req.body || {};
    res.json(F.update(req.params.id, { title, location, category, priority, status, assignee }, req.who));
  });
  app.post('/api/facility/:id/notes', (req, res) => {
    if (!F.get(req.params.id) || !req.body?.text) return res.status(400).json({ error: 'bad request' });
    F.addEvent(req.params.id, 'note', req.who, String(req.body.text));
    res.json({ ok: true });
  });
  app.delete('/api/facility/:id', (req, res) => res.json(F.remove(req.params.id, req.who)));
  app.post('/api/facility/:id/restore', (req, res) => res.json(F.restore(req.params.id, req.who)));
  app.get('/export/facility.csv', (_req, res) => {
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const fmt = (iso) => (iso ? iso.slice(0, 16).replace('T', ' ') : '');
    const head = 'מספר,תקלה,מיקום,סוג,דחיפות,סטטוס,אחראי,דיווח,נפתחה,נסגרה,זמן טיפול (שעות)';
    const lines = F.list().map((t) =>
      [fLabel(t.id), t.title, t.location, F_CATEGORY_LABEL[t.category] || 'אחר', F_PRIORITY_HE[t.priority], F_STATUS_HE[t.status], t.assignee, t.reporter, fmt(t.created_at), fmt(t.closed_at),
        t.closed_at ? ((Date.parse(t.closed_at) - Date.parse(t.created_at)) / 3_600_000).toFixed(2) : ''].map(q).join(',')
    );
    res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="general-faults.csv"').send('\uFEFF' + [head, ...lines].join('\r\n'));
  });

  app.get('/api/categories', (_req, res) => res.json(ALL_CATEGORIES.map(({ key, label }) => ({ key, label }))));

  app.get('/api/analysis', (req, res) => {
    const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 730);
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const level = ['wc', 'machine', 'equipment'].includes(req.query.level) ? req.query.level : 'equipment';
    res.json(
      analyze(store.ticketsSince(since), {
        days,
        level,
        category: String(req.query.category || ''),
        eqType: String(req.query.eqType || ''),
        wc: String(req.query.wc || ''),
        workcenters: store.listWorkCenters(),
      })
    );
  });

  // All tickets as CSV for Excel (management reports).
  app.get('/export/tickets.csv', (req, res) => {
    const days = Math.min(Math.max(Number(req.query.days) || 365, 1), 3650);
    const rows = store.ticketsSince(new Date(Date.now() - days * 86_400_000).toISOString());
    const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const fmt = (iso) => (iso ? iso.slice(0, 16).replace('T', ' ') : '');
    const hours = (t) => (t.closed_at ? ((Date.parse(t.closed_at) - Date.parse(t.created_at)) / 3_600_000).toFixed(2) : '');
    const wcOf = new Map(store.listWorkCenters().map((w) => [w.machine, w.wc]));
    const head = 'מספר,מרכז עבודה,מכונה,סוג ציוד,מספר ציוד,מק"ט ציוד,תיאור ציוד,סוג תקלה,תקלה,דחיפות,סטטוס,דיווח,טיפל,נפתחה,נסגרה,זמן תיקון (שעות)';
    const lines = rows.map((t) =>
      [t.id, wcOf.get(machineOf(t)) || '', t.machine, EQ_TYPES[t.eq_type] || '', t.eq_number, t.eq_sku, t.eq_desc, CATEGORY_LABEL[t.category] || 'אחר', t.title, t.priority, STATUS_HE[t.status], t.reporter, handlerOf(t), fmt(t.created_at), fmt(t.closed_at), hours(t)].map(q).join(',')
    );
    res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="tickets.csv"').send('\uFEFF' + [head, ...lines].join('\r\n'));
  });

  app.get('/api/stats', (req, res) => res.json(store.stats(Number(req.query.days) || 30)));

  return app;
}
