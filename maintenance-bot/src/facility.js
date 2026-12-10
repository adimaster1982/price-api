// General (non-machine) faults: a completely separate tracker – own tables, numbering ("ת-12"),
// dashboard page and WhatsApp flow (private messages to the bot). Nothing here appears in the
// machine tickets, the group, the reports or the machine analysis.

export const F_STATUSES = ['open', 'in_progress', 'waiting', 'closed'];
export const F_STATUS_HE = { open: 'פתוחה', in_progress: 'בטיפול', waiting: 'ממתינה', closed: 'סגורה' };
export const F_PRIORITY_HE = { urgent: 'דחופה', normal: 'רגילה', low: 'נמוכה' };

export const F_CATEGORIES = [
  { key: 'electric', label: 'חשמל ותאורה', re: /(חשמל|תאורה|נורה|מנורה|שקע|מפסק|קצר|נשרף|אין זרם|לא נדלק)/i },
  { key: 'ac', label: 'מיזוג ואוורור', re: /(מזגן|מיזוג|קירור|חם מדי|קר מדי|מאוורר|אוורור|וונטה)/i },
  { key: 'plumbing', label: 'אינסטלציה ומים', re: /(נזיל|נוזל|דולף|דליפ|ברז|כיור|אסלה|שירותים|סתימ|סתום|ביוב|מים|ניקוז|מקלחת|דוד)/i },
  { key: 'building', label: 'מבנה, דלתות וחלונות', re: /(דלת|חלון|תריס|גג|קיר|רצפה|תקרה|מדרגות|מנעול|ידית|שער|גדר|סדק|חור|רטיבות)/i },
  { key: 'it', label: 'מחשבים ותקשורת', re: /(מחשב|מדפסת|רשת|אינטרנט|wifi|וויפי|טלפון|מסך|מקלדת|עכבר|שרת|מצלמ)/i },
  { key: 'safety', label: 'בטיחות', re: /(בטיחות|מטף|כיבוי|חירום|יציאת|החלקה|מפגע|סכנה|עזרה ראשונה)/i },
  { key: 'cleaning', label: 'ניקיון ופסולת', re: /(ניקיון|לנקות|מלוכלך|פח|פסולת|אשפה|זבל|מכולה)/i },
  { key: 'vehicles', label: 'מלגזות וכלי רכב', re: /(מלגזה|מלגזות|רכב|עגלה|משטח|טרנספלט|סוללה)/i },
  { key: 'furniture', label: 'ריהוט וציוד משרדי', re: /(כיסא|שולחן|ארון|מדף|ריהוט|לוקר)/i },
];
export const F_OTHER = { key: 'other', label: 'אחר' };
export const F_CATEGORY_LABEL = Object.fromEntries([...F_CATEGORIES, F_OTHER].map((c) => [c.key, c.label]));
export const fCategorize = (text = '') => (F_CATEGORIES.find((c) => c.re.test(text)) || F_OTHER).key;

export const fLabel = (id) => `ת-${id}`;
const now = () => new Date().toISOString();

export function initFacilityTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS f_tickets (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      title         TEXT NOT NULL,
      location      TEXT NOT NULL DEFAULT '',
      category      TEXT NOT NULL DEFAULT 'other',
      priority      TEXT NOT NULL DEFAULT 'normal',
      status        TEXT NOT NULL DEFAULT 'open',
      assignee      TEXT NOT NULL DEFAULT '',
      reporter      TEXT NOT NULL DEFAULT '',
      reporter_jid  TEXT NOT NULL DEFAULT '',
      created_at    TEXT NOT NULL,
      updated_at    TEXT NOT NULL,
      closed_at     TEXT,
      closed_by     TEXT NOT NULL DEFAULT '',
      deleted_at    TEXT,
      notified_at   TEXT
    );
    CREATE TABLE IF NOT EXISTS f_events (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id  INTEGER NOT NULL,
      type       TEXT NOT NULL,
      author     TEXT NOT NULL DEFAULT '',
      text       TEXT NOT NULL DEFAULT '',
      media_path TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS f_events_ticket ON f_events(ticket_id);
    CREATE TABLE IF NOT EXISTS f_msg_links (
      msg_id    TEXT PRIMARY KEY,
      ticket_id INTEGER NOT NULL
    );
  `);
}

export class FacilityStore {
  constructor(db) {
    this.db = db;
    this.onClosed = null; // (ticket) => notify the reporter
    this.onCreated = null; // (ticket) => e.g. let the facility manager know
  }

  create({ title, location = '', category = '', priority = 'normal', reporter = '', reporterJid = '' }) {
    const t = now();
    const res = this.db
      .prepare(
        `INSERT INTO f_tickets(title, location, category, priority, reporter, reporter_jid, created_at, updated_at)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(title, location, category || fCategorize(`${title} ${location}`), ['urgent', 'normal', 'low'].includes(priority) ? priority : 'normal', reporter, reporterJid, t, t);
    const id = Number(res.lastInsertRowid);
    this.addEvent(id, 'created', reporter, title);
    const created = this.get(id);
    this.onCreated?.(created);
    return created;
  }

  get(id) {
    return this.db.prepare('SELECT * FROM f_tickets WHERE id = ?').get(Number(id)) || null;
  }

  list({ status } = {}) {
    const order = `ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END, created_at`;
    if (status === 'deleted') return this.db.prepare('SELECT * FROM f_tickets WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC LIMIT 500').all();
    if (status === 'active') return this.db.prepare(`SELECT * FROM f_tickets WHERE status != 'closed' AND deleted_at IS NULL ${order}`).all();
    if (F_STATUSES.includes(status)) return this.db.prepare('SELECT * FROM f_tickets WHERE status = ? AND deleted_at IS NULL ORDER BY updated_at DESC').all(status);
    return this.db.prepare('SELECT * FROM f_tickets WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 1000').all();
  }

  open() {
    return this.list({ status: 'active' });
  }

  update(id, fields, author = '') {
    const ticket = this.get(id);
    if (!ticket) return null;
    const changes = [];
    for (const key of ['title', 'location', 'category', 'priority', 'status', 'assignee']) {
      if (fields[key] === undefined || fields[key] === null) continue;
      const v = String(fields[key]).trim();
      if (key === 'status' && !F_STATUSES.includes(v)) continue;
      if (key === 'priority' && !['urgent', 'normal', 'low'].includes(v)) continue;
      if (v !== ticket[key]) changes.push([key, v]);
    }
    if (!changes.length) return ticket;
    const t = now();
    const status = changes.find(([k]) => k === 'status')?.[1];
    const sets = changes.map(([k]) => `${k} = ?`).join(', ');
    const extra = status === 'closed' ? ', closed_at = ?, closed_by = ?' : status ? ", closed_at = NULL, closed_by = '', notified_at = NULL" : '';
    const params = [...changes.map(([, v]) => v), t, ...(status === 'closed' ? [t, author] : []), Number(id)];
    this.db.prepare(`UPDATE f_tickets SET ${sets}, updated_at = ?${extra} WHERE id = ?`).run(...params);
    const label = { title: 'כותרת', location: 'מיקום', category: 'סוג', priority: 'דחיפות', status: 'סטטוס', assignee: 'אחראי' };
    for (const [k, v] of changes) {
      const shown = k === 'status' ? F_STATUS_HE[v] : k === 'priority' ? F_PRIORITY_HE[v] : k === 'category' ? F_CATEGORY_LABEL[v] || v : v;
      this.addEvent(id, k === 'status' ? 'status' : 'change', author, `${label[k]}: ${shown}`);
    }
    const updated = this.get(id);
    if (status === 'closed' && ticket.status !== 'closed') this.onClosed?.(updated);
    return updated;
  }

  /**
   * The reporter said the new fault is the same as an earlier one: move its messages, photos and
   * links into `dstId`, add its text as details, and remove it (restorable).
   */
  mergeInto(srcId, dstId, author = '') {
    const src = this.get(srcId), dst = this.get(dstId);
    if (!src || !dst || src.id === dst.id) return null;
    this.db.exec('BEGIN');
    try {
      this.db.prepare(`UPDATE f_events SET ticket_id = ? WHERE ticket_id = ? AND type NOT IN ('created', 'deleted', 'restored')`).run(dst.id, src.id);
      this.db.prepare('UPDATE f_msg_links SET ticket_id = ? WHERE ticket_id = ?').run(dst.id, src.id);
      this.db.prepare('UPDATE f_tickets SET deleted_at = ? WHERE id = ?').run(now(), src.id);
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
    this.addEvent(dst.id, 'update', author, src.title);
    this.addEvent(src.id, 'deleted', author, `אוחדה עם ${fLabel(dst.id)}`);
    if (dst.title.length <= 60 && !dst.title.includes(src.title)) this.update(dst.id, { title: `${dst.title} – ${src.title}`.slice(0, 140) }, author);
    if (src.priority === 'urgent' && dst.priority !== 'urgent') this.update(dst.id, { priority: 'urgent' }, author);
    return this.get(dst.id);
  }

  markNotified(id) {
    this.db.prepare('UPDATE f_tickets SET notified_at = ? WHERE id = ?').run(now(), Number(id));
  }

  remove(id, author = '') {
    if (!this.get(id)) return null;
    this.db.prepare('UPDATE f_tickets SET deleted_at = ? WHERE id = ?').run(now(), Number(id));
    this.addEvent(id, 'deleted', author, 'נמחקה – לא רלוונטית');
    return this.get(id);
  }

  restore(id, author = '') {
    if (!this.get(id)) return null;
    this.db.prepare('UPDATE f_tickets SET deleted_at = NULL WHERE id = ?').run(Number(id));
    this.addEvent(id, 'restored', author, 'שוחזרה');
    return this.get(id);
  }

  addEvent(ticketId, type, author, text, mediaPath = null) {
    this.db
      .prepare('INSERT INTO f_events(ticket_id, type, author, text, media_path, created_at) VALUES(?, ?, ?, ?, ?, ?)')
      .run(Number(ticketId), type, author || '', text || '', mediaPath, now());
    this.db.prepare('UPDATE f_tickets SET updated_at = ? WHERE id = ?').run(now(), Number(ticketId));
  }

  events(ticketId) {
    return this.db.prepare('SELECT * FROM f_events WHERE ticket_id = ? ORDER BY id').all(Number(ticketId));
  }

  linkMessage(msgId, ticketId) {
    if (!msgId) return;
    this.db
      .prepare('INSERT INTO f_msg_links(msg_id, ticket_id) VALUES(?, ?) ON CONFLICT(msg_id) DO UPDATE SET ticket_id = excluded.ticket_id')
      .run(msgId, Number(ticketId));
  }

  ticketForMessage(msgId) {
    if (!msgId) return null;
    return this.db.prepare('SELECT ticket_id FROM f_msg_links WHERE msg_id = ?').get(msgId)?.ticket_id ?? null;
  }

  /** The sender's latest open fault from the last `minutes` (for follow-up messages and photos). */
  recentBy(jid, minutes) {
    const since = new Date(Date.now() - minutes * 60_000).toISOString();
    return (
      this.db
        .prepare(`SELECT * FROM f_tickets WHERE reporter_jid = ? AND updated_at >= ? AND status != 'closed' AND deleted_at IS NULL ORDER BY id DESC LIMIT 1`)
        .get(jid, since) || null
    );
  }

  stats(days = 30) {
    const since = new Date(Date.now() - days * 86_400_000).toISOString();
    const byStatus = Object.fromEntries(F_STATUSES.map((s) => [s, 0]));
    for (const r of this.db.prepare('SELECT status, COUNT(*) AS n FROM f_tickets WHERE deleted_at IS NULL GROUP BY status').all()) byStatus[r.status] = r.n;
    const closed = this.db.prepare('SELECT created_at, closed_at FROM f_tickets WHERE closed_at >= ? AND deleted_at IS NULL').all(since);
    const opened = this.db.prepare('SELECT COUNT(*) AS n FROM f_tickets WHERE created_at >= ? AND deleted_at IS NULL').get(since).n;
    const avgHours = closed.length ? closed.reduce((a, r) => a + (Date.parse(r.closed_at) - Date.parse(r.created_at)), 0) / closed.length / 3_600_000 : null;
    const byCategory = this.db
      .prepare('SELECT category, COUNT(*) AS n FROM f_tickets WHERE created_at >= ? AND deleted_at IS NULL GROUP BY category ORDER BY n DESC')
      .all(since)
      .map((r) => ({ key: r.category, label: F_CATEGORY_LABEL[r.category] || 'אחר', n: r.n }));
    return { days, byStatus, opened, closed: closed.length, avgHours, byCategory };
  }
}
