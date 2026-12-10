// Private messages to the bot -> general (non-machine) faults. Anyone may report.
import { fLabel, F_STATUS_HE, fCategorize } from './facility.js';

const CHITCHAT = /^(תודה|תודה רבה|שלום|היי|הי|בוקר טוב|ערב טוב|צהריים טובים|לילה טוב|אוקיי|אוקי|ok|okay|סבבה|מעולה|יופי|👍|🙏|❤️|😊)[\s!.,]*$/i;
const CLOSE = /^(תוקן|תוקנה|טופל|טופלה|סגור|נסגר|בוצע|הסתדר|✅)[\s!.]*$/;

/** "תקלות": the open general faults, compact. */
export function formatFacilityList(tickets) {
  if (!tickets.length) return '✅ אין תקלות כלליות פתוחות.';
  const line = (t, i) => {
    let title = t.title.replace(/\s+/g, ' ').trim();
    if (title.length > 40) title = title.slice(0, 39) + '…';
    return `${i + 1}. ${fLabel(t.id)} ${t.priority === 'urgent' ? '🔴' : ''}${title}${t.location ? ` · ${t.location}` : ''}${t.assignee ? ` · ${t.assignee}` : ''}`;
  };
  return `🏢 תקלות כלליות פתוחות (${tickets.length})\n` + tickets.map(line).join('\n');
}

export function isFacilityListCommand(text) {
  return /^!?\s*(תקלות|תקלות כלליות)\s*!?$/.test(String(text || '').replace(/[‎‏‪-‮]/g, '').trim());
}

/**
 * msg: { id, text, sender, jid, quotedId, media: {kind, path} | null }
 * returns actions: { type: 'reply', text, linkTicket? } | { type: 'react', emoji }
 */
// A text sent within `followupMinutes` of the reporter's last message adds details to that fault;
// a photo without text within `photoMinutes` is attached to it.
export function createFacilityAgent({ facility, followupMinutes = 1, photoMinutes = 5 }) {
  const pending = new Map(); // jid -> [{ media, msgId }] photos waiting for a description

  function attach(ticketId, msg, media) {
    facility.addEvent(ticketId, 'media', msg.sender, media.kind === 'audio' ? '🎤 הודעה קולית' : '📷 תמונה', media.path);
  }

  function flush(jid, ticketId, msg) {
    for (const p of pending.get(jid) || []) {
      attach(ticketId, msg, p.media);
      facility.linkMessage(p.msgId, ticketId);
    }
    pending.delete(jid);
  }

  return function handle(msg) {
    const text = (msg.text || '').trim();
    if (isFacilityListCommand(text)) return [{ type: 'reply', text: formatFacilityList(facility.open()) }];

    const quoted = facility.ticketForMessage(msg.quotedId);
    const quotedTicket = quoted ? facility.get(quoted) : null;
    const recent = facility.recentBy(msg.jid, followupMinutes);
    const recentForPhoto = facility.recentBy(msg.jid, photoMinutes);

    // A photo / voice note without text.
    if (!text) {
      if (!msg.media) return [];
      const target = quotedTicket && quotedTicket.status !== 'closed' ? quotedTicket : recentForPhoto;
      if (target) {
        attach(target.id, msg, msg.media);
        facility.linkMessage(msg.id, target.id);
        return [{ type: 'react', emoji: '📎' }];
      }
      const list = pending.get(msg.jid) || [];
      list.push({ media: msg.media, msgId: msg.id });
      pending.set(msg.jid, list);
      return list.length > 1 ? [] : [{ type: 'reply', text: msg.media.kind === 'audio' ? '🎤 קיבלתי הקלטה, אבל אני לא יודע לשמוע הקלטות. כתבו בבקשה מה התקלה ואיפה.' : '📷 קיבלתי תמונה. כתבו בבקשה מה התקלה ואיפה (למשל: נזילה בשירותים קומה 2).' }];
    }

    if (CHITCHAT.test(text)) return [];

    // A reply to the bot's confirmation (or to an earlier message of this fault): an update.
    if (quotedTicket && !quotedTicket.deleted_at) {
      if (msg.media) attach(quotedTicket.id, msg, msg.media);
      facility.linkMessage(msg.id, quotedTicket.id);
      if (CLOSE.test(text) && quotedTicket.status !== 'closed') {
        facility.update(quotedTicket.id, { status: 'closed' }, msg.sender); // the reporter gets the "טופלה" notice
        return [{ type: 'react', emoji: '✅' }];
      }
      facility.addEvent(quotedTicket.id, 'update', msg.sender, text);
      return [{ type: 'react', emoji: '👍' }];
    }

    // A second message right after the first one ("יש נזילה" … "בשירותים בקומה 2"): more details –
    // unless it is clearly a different fault ("מלגזה בקושי זזה" … "דלת המחסן לא נסגרת").
    const msgCat = fCategorize(text);
    const differentFault = recent && msgCat !== 'other' && recent.category !== 'other' && msgCat !== recent.category;
    if (recent && !differentFault) {
      facility.addEvent(recent.id, 'update', msg.sender, text);
      if (recent.title.length <= 40 && !recent.title.includes(text)) facility.update(recent.id, { title: `${recent.title} – ${text}`.slice(0, 140) }, msg.sender);
      if (msg.media) attach(recent.id, msg, msg.media);
      flush(msg.jid, recent.id, msg);
      facility.linkMessage(msg.id, recent.id);
      return [{ type: 'react', emoji: '👍' }];
    }

    // A new general fault.
    const urgent = /(דחו[ףפ]|מיידי|סכנה|שריפ|עשן|הצפה|קצר|מסוכן|פציע|נפגע|בטיחות)/.test(text);
    const t = facility.create({ title: text.replace(/\s+/g, ' ').slice(0, 140), priority: urgent ? 'urgent' : 'normal', reporter: msg.sender, reporterJid: msg.jid });
    if (msg.media) attach(t.id, msg, msg.media);
    flush(msg.jid, t.id, msg);
    facility.linkMessage(msg.id, t.id);
    return [
      {
        type: 'reply',
        linkTicket: t.id,
        text: `🛠️ נפתחה תקלה ${fLabel(t.id)}\n${t.title}\nתודה! נעדכן כשתטופל.\nלפרטים או תמונה נוספת – ענו (Reply) להודעה זו.`,
      },
    ];
  };
}

/** Message to the reporter when the fault is closed. */
export function closedNotice(t) {
  return `✅ התקלה ${fLabel(t.id)} טופלה${t.closed_by && !t.closed_by.startsWith('לוח בקרה') ? ` (${t.closed_by})` : ''}\n${t.title}`;
}

export { F_STATUS_HE };

/**
 * Tell the facility manager(s) about every new general fault. Sent after `delayMs`, so the
 * details and photo the reporter sends right after the first message are included.
 */
export function createNewFaultNotifier({ facility, phones, send, delayMs = 90_000, logger = console }) {
  return function onCreated(t) {
    if (!phones.length) return;
    setTimeout(async () => {
      const cur = facility.get(t.id);
      if (!cur || cur.deleted_at || cur.status === 'closed') return; // cancelled or solved meanwhile
      const photos = facility.events(t.id).filter((e) => e.media_path).length;
      const text =
        `🏢 נפתחה תקלה כללית ${fLabel(cur.id)}${cur.priority === 'urgent' ? ' 🔴 דחופה' : ''}\n` +
        `${cur.title}${cur.location ? `\n📍 ${cur.location}` : ''}\n` +
        `דיווח: ${cur.reporter || '—'}${photos ? ` · 📷 ${photos}` : ''}`;
      const reporter = String(cur.reporter_jid || '').split('@')[0];
      for (const p of phones) {
        if (p === reporter) continue; // the manager reported it himself
        try {
          await send(`${p}@s.whatsapp.net`, text);
        } catch (e) {
          logger.warn('[facility] could not notify about a new fault:', e.message);
        }
      }
    }, delayMs);
  };
}
