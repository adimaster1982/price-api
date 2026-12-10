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
// A photo without text within `photoMinutes` of the reporter's last message is attached to that fault.
// A text while the reporter has a fault from the last `askMinutes` opens a new fault and asks
// whether it is the same one ("2" merges it). A clearly different fault is new without asking.
const SAME_ANSWER = /^(2|אותה|אותה תקלה|המשך|אותו דבר|זה המשך)[\s!.]*$/;
const NEW_ANSWER = /^(1|חדשה|תקלה חדשה|זו חדשה)[\s!.]*$/;

export function createFacilityAgent({ facility, photoMinutes = 1, askMinutes = 10, answerMinutes = 30 }) {
  const pending = new Map(); // jid -> [{ media, msgId }] photos waiting for a description
  const asked = new Map(); // jid -> { newId, oldId, at } "is it the same fault?" waiting for an answer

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

    // The answer to "same fault or a new one?"
    const q = asked.get(msg.jid);
    if (q && text) {
      asked.delete(msg.jid);
      if (Date.now() - q.at < answerMinutes * 60_000) {
        if (SAME_ANSWER.test(text)) {
          facility.mergeInto(q.newId, q.oldId, msg.sender);
          return [{ type: 'reply', text: `✅ צורף ל-${fLabel(q.oldId)} (ו-${fLabel(q.newId)} בוטלה)` }];
        }
        if (NEW_ANSWER.test(text)) return [{ type: 'reply', text: `👍 ${fLabel(q.newId)} נשארת תקלה נפרדת` }];
      }
    }

    const quoted = facility.ticketForMessage(msg.quotedId);
    const quotedTicket = quoted ? facility.get(quoted) : null;
    const recent = facility.recentBy(msg.jid, askMinutes);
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

    // A different kind of fault ("מלגזה בקושי זזה" … "דלת המחסן לא נסגרת") is clearly new;
    // otherwise, with a recent fault of this reporter, it is new too – but we ask.
    const msgCat = fCategorize(text);
    const clearlyDifferent = recent && msgCat !== 'other' && recent.category !== 'other' && msgCat !== recent.category;
    const askAbout = recent && !clearlyDifferent ? recent : null;

    // A new general fault.
    const urgent = /(דחו[ףפ]|מיידי|סכנה|שריפ|עשן|הצפה|קצר|מסוכן|פציע|נפגע|בטיחות)/.test(text);
    const t = facility.create({ title: text.replace(/\s+/g, ' ').slice(0, 140), priority: urgent ? 'urgent' : 'normal', reporter: msg.sender, reporterJid: msg.jid });
    if (msg.media) attach(t.id, msg, msg.media);
    flush(msg.jid, t.id, msg);
    facility.linkMessage(msg.id, t.id);
    if (askAbout) asked.set(msg.jid, { newId: t.id, oldId: askAbout.id, at: Date.now() });
    const short = (x) => (x.length > 40 ? x.slice(0, 39) + '…' : x);
    return [
      {
        type: 'reply',
        linkTicket: t.id,
        text:
          `🛠️ נפתחה תקלה ${fLabel(t.id)}\n${t.title}\nתודה! נעדכן כשתטופל.\nלפרטים או תמונה נוספת – ענו (Reply) להודעה זו.` +
          (askAbout ? `\n\n❓ זו תקלה חדשה, או המשך של ${fLabel(askAbout.id)} (${short(askAbout.title)})?\nאם זה המשך – ענו *2*. אם חדשה – אין צורך לענות.` : ''),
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
