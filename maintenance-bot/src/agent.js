// Transport-independent ticket logic: takes a normalized group message,
// updates the store, and returns what should be sent back to the group.
import { STATUS_HE, PRIORITY_HE } from './db.js';
import { categorize } from './categories.js';
import { detectEquipment, TYPES as EQ_TYPES } from './equipment.js';

const PRIORITY_ICON = { urgent: '🔴', normal: '🟡', low: '⚪' };

export function formatDuration(ms) {
  const totalMin = Math.max(0, Math.round(ms / 60_000));
  const d = Math.floor(totalMin / 1440);
  const h = Math.floor((totalMin % 1440) / 60);
  const m = totalMin % 60;
  if (d) return `${d} ימים ${h} שעות`;
  if (h) return `${h}:${String(m).padStart(2, '0')} שעות`;
  return `${m} דקות`;
}

// WhatsApp lines carry no times (how long a ticket is open) – that is shown only in the dashboard analysis.
export function ticketShort(t) {
  const who = t.assignee ? ` · ${t.assignee}` : '';
  return `${PRIORITY_ICON[t.priority] || ''} #${t.id} ${t.machine ? t.machine + ' – ' : ''}${t.title} (${STATUS_HE[t.status]}${who})`;
}

// Short "how to answer" footer, with examples taken from the first open ticket.
export function howToAnswer(tickets) {
  // Prefer a ticket on an injection machine / robot (plain 3-digit number) for the examples.
  const t = tickets.find((x) => /\b\d{3}\b/.test(x.machine) && (!x.eq_type || ['injection', 'robot'].includes(x.eq_type))) || tickets[0];
  const id = t?.id ?? 12;
  const no = t?.machine?.match(/\d{3}/)?.[0] || '339';
  return (
    `✍️ לעדכון / סגירה – כותבים מספר קריאה או מכונה + מה נעשה (אין צורך ב-Reply):\n` +
    `\`#${id} תוקן\` · \`${no} תוקן\` · \`${no} אני בדרך\` · \`${no} הזמנתי חלק\``
  );
}

export function formatOpenList(tickets, { withHelp = false } = {}) {
  if (!tickets.length) return '✅ אין קריאות פתוחות.';
  // Numbered by handling priority (1 = first).
  return `📋 קריאות פתוחות (${tickets.length}):\n` + tickets.map(compactLine).join('\n') + (withHelp ? `\n\n${howToAnswer(tickets)}` : '');
}

export const WELCOME_TEXT = `👋 שלום לכולם, אני בוט האחזקה (פיילוט).
מעכשיו כל תקלה שנכתבת כאן נפתחת אצלי כקריאה עם מספר.

*איך פותחים קריאה:*
כותבים *מספר מכונה / ציוד + מה הבעיה*
למשל: \`339 מפיל מוצרים\` · \`447 תקלה בשסתום\` · \`תנור 705 לא מחמם\`
⚠️ בלי מספר מכונה או ציוד – לא נפתחת קריאה.
פרטים נוספים – אפשר בהודעה נפרדת מיד אחרי (עד 15 דקות), או ב-Reply להודעה.
תמונה – עם כיתוב של מספר מכונה ובעיה.

*עדכון:* עונים (Reply) להודעה המקורית של התקלה, למשל "הזמנתי חלק" / "אני בדרך"
*סגירה:* Reply להודעה המקורית – "תוקן"

על פתיחה, עדכון וסגירה הבוט לא כותב – רק מסמן על ההודעה:
📝 נרשמה · 🔧 בטיפול · ⏳ ממתינה לחלק · ✅ נסגרה

*פקודות:* קריאות (רשימת הפתוחות – נשלחת אליכם בפרטי) · קריאה 12 · עזרה
אפשר גם לשלוח לבוט הודעה פרטית: *קריאות*`;

export const HELP_TEXT = `🤖 בוט האחזקה
• לפתיחת קריאה – פשוט כתבו את התקלה (למשל: "מכונה 7 דולפת שמן, עצרה ייצור").
• תמונה – רצוי עם כיתוב: מספר מכונה ומה הבעיה.\n• לעדכון – ענו (Reply) להודעה המקורית של התקלה, או כתבו #מספר.
• לסגירה – ענו "תוקן" / "סגור".
• עדיפות – רשימה מצומצמת לקביעת עדיפות (בפרטי) · עדיפות #12 1 – קביעה
• פקודות: קריאות (רשימת הפתוחות – נשלחת אליכם בפרטי) · דוח (דוח הבוקר לקבוצה) · קריאה 12 · סגור 12 · הנחיות · עזרה
• אפשר גם לשלוח לבוט בפרטי: קריאות · קריאה 12
• תקלה שאינה במכונה (מזגן, נזילה, דלת…) – שולחים לבוט *בפרטי*, לא בקבוצה. "תקלות" בפרטי – רשימת התקלות הכלליות
• אפשר גם לשאול: "מה פתוח על מכונה 12?"`;

const ASK_DETAILS = (kind) =>
  kind === 'audio'
    ? '🎤 קיבלתי הקלטה, אבל אני לא יודע לשמוע הקלטות.\nנא לכתוב (Reply להקלטה): *מספר מכונה + מה הבעיה*\nלמשל: 339 מפיל מוצרים'
    : '📷 קיבלתי תמונה. כדי לפתוח קריאה – ענו (Reply) לתמונה עם *מספר המכונה ומה הבעיה*.\nלמשל: 339 מפיל מוצרים';

const STATUS_EMOJI = { open: '📝', in_progress: '🔧', waiting_parts: '⏳', closed: '✅' };

/**
 * feedback: 'react' – only an emoji reaction on the worker's message (default, keeps the group clean)
 *           'messages' – a text reply for every open / status change / close
 */
/**
 * Read-only commands that also work in a private chat with the bot.
 * Returns the reply text, or null when the text is not such a command.
 */
const STATUS_SHORT = { open: 'פתוחה', in_progress: 'בטיפול', waiting_parts: 'ממתינה', closed: 'סגורה' };

/** One compact line: "1. #34 225 רנרים במוצרים · דני" (who handles it, if anyone). */
export function compactLine(t, i = 0) {
    const no = t.machine?.match(/\d{2,3}/)?.[0] || t.eq_number || '';
    const where = no || t.machine || ''; // "אולם B" has no number – keep the name
    // Title without the machine number and the "רובוט –" prefix, cut short.
    let title = t.title.replace(/^רובוט – /, '').replace(new RegExp(`(מכונה\\s*)?\\b${no}\\b`), '').replace(/\s+/g, ' ').trim();
    if (title.length > 28) title = title.slice(0, 27) + '…';
    const urgent = t.priority === 'urgent' ? '🔴' : '';
    // No status and no times in WhatsApp lists – kept short; the dashboard shows both.
    return `${t.order ?? i + 1}. #${t.id} ${urgent}${where ? `${where} ` : ''}${title}${t.assignee ? ` · ${t.assignee}` : ''}`;
  }

/** The most compact list of open tickets, numbered by handling priority. */
export function formatPriorityList(tickets) {
  if (!tickets.length) return '✅ אין קריאות פתוחות.';

  return (
    `📋 עדיפויות (${tickets.length})\n` +
    tickets.map(compactLine).join('\n') +
    `\n\nלקביעה: עדיפות #${tickets[0].id} 1 · כמה: עדיפות #12 1 #15 2 · 0 = אוטומטי`
  );
}

/**
 * Post the priority list to the group after priorities change – once the changes stop for
 * `delayMs` (several ▲▼ clicks or "עדיפות #12 1 #15 2" give one message, not many).
 */
export function createPriorityBroadcast({ store, send, delayMs = 120_000, logger = console }) {
  let timer = null;
  const authors = new Set();
  return function onRankChange(author) {
    const who = String(author || '').replace(/^לוח בקרה \((.+)\)$/, '$1');
    if (who) authors.add(who);
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const by = [...authors].join(', ');
      authors.clear();
      const list = formatPriorityList(store.openTickets());
      try {
        await send(`🔄 העדיפויות עודכנו${by ? ` (${by})` : ''}\n${list}`);
      } catch (e) {
        logger.error('[agent] priority broadcast failed', e.message);
      }
    }, delayMs);
  };
}

/**
 * "עדיפות" – the compact list; "עדיפות #12 1 #15 2" – set priorities, then the list.
 * Returns { text, changed } or null when the text is not this command.
 */
export function priorityCommand(store, cmd, author = '') {
  const m = cmd.match(/^(?:עדיפות|עדיפויות|priority)(?:\s+([\s\S]*))?$/i);
  if (!m) return null;
  const nums = (m[1] || '').match(/\d+/g) || [];
  const notes = [];
  if (nums.length % 2) {
    notes.push('⚠️ כתבו בזוגות: מספר קריאה ואז עדיפות, למשל: עדיפות #12 1');
  } else {
    for (let i = 0; i < nums.length; i += 2) {
      const [id, rank] = [Number(nums[i]), Number(nums[i + 1])];
      const t = store.getTicket(id);
      if (!t || t.deleted_at || t.status === 'closed') notes.push(`⚠️ אין קריאה פתוחה #${id}`);
      else store.setRank(id, rank === 0 ? null : rank, author || 'וואטסאפ');
    }
  }
  const text = (notes.length ? notes.join('\n') + '\n\n' : '') + formatPriorityList(store.openTickets());
  return { text, changed: nums.length > 0 && !(nums.length % 2) };
}

export function privateCommand(store, text, author = '') {
  let cmd = String(text || '').replace(/[\u200e\u200f\u202a-\u202e]/g, '').trim();
  cmd = cmd.replace(/^!+|!+$/g, '').trim();
  const pr = priorityCommand(store, cmd, author);
  if (pr) return pr.text;
  if (/^(קריאות|פתוחות|open)$/i.test(cmd)) return formatOpenList(store.openTickets(), { withHelp: true });
  const show = cmd.match(/^(?:קריאה|ticket)\s*#?(\d+)$/i);
  if (show) {
    const t = store.getTicket(Number(show[1]));
    if (!t || t.deleted_at) return `לא נמצאה קריאה #${show[1]}`;
    const hist = store.events(t.id).slice(-8).map((e) => `• ${e.created_at.slice(5, 16).replace('T', ' ')} ${e.author}: ${e.text}`).join('\n');
    return `${ticketShort(t)}\n${hist}`;
  }
  if (/^(עזרה|help)$/i.test(cmd)) return HELP_TEXT;
  return null;
}

export function createAgent({ store, classify, logger = console, recentSize = 8, pendingMinutes = 30, askEveryMinutes = 5, feedback = 'react', followupMinutes = 15, listReply = 'private' }) {
  // Does the message name a machine / equipment number? Without one no ticket is opened.
  const hasEquipmentNumber = (text, machine = '') => /\d/.test(machine) || !!detectEquipment(text, machine).number;

  /**
   * A follow-up message from the reporter ("452 תקלה במכונה" … then "הרובוט לא מוציא את החלק"):
   * add it to the ticket, enrich a short title, and refine category / equipment / priority.
   */
  function addDescription(ticket, msg, text, decision) {
    store.addEvent(ticket.id, 'update', msg.sender, text);
    store.linkMessage(msg.id, ticket.id);
    attachMedia(ticket.id, msg);
    flushPending(msg.senderPhone, ticket.id);
    const fields = {};
    if (ticket.title.length <= 30 && !ticket.title.includes(text)) fields.title = `${ticket.title} – ${text}`.slice(0, 120);
    const combined = `${ticket.title} ${text}`;
    if (!ticket.category || ['other', 'machine_general'].includes(ticket.category)) {
      fields.category = categorize(combined, { eqType: ticket.eq_type, machine: ticket.machine });
    }
    if (decision?.priority === 'urgent' && ticket.priority !== 'urgent') fields.priority = 'urgent';
    if (Object.keys(fields).length) store.updateTicket(ticket.id, fields, msg.sender);
    // "452 תקלה במכונה" + "הרובוט לא מוציא" -> the robot of machine 452.
    if (!ticket.eq_type || ticket.eq_type === 'injection') {
      const eq = detectEquipment(combined, ticket.machine);
      if (eq.type && eq.type !== ticket.eq_type) store.setTicketEquipment(ticket.id, eq.type, eq.number || ticket.eq_number);
    }
    return [
      feedback === 'messages'
        ? { type: 'reply', quoteId: msg.id, ticketId: ticket.id, text: `📝 התיאור נוסף לקריאה #${ticket.id}` }
        : { type: 'react', emoji: '👍', msgId: msg.id },
    ];
  }

  // Acknowledge a ticket change: emoji on the message, or a text reply.
  const ack = (msgId, status, ticketId, text) =>
    feedback === 'messages'
      ? { type: 'reply', quoteId: msgId, ticketId, text }
      : { type: 'react', emoji: STATUS_EMOJI[status], msgId };

  const recent = [];
  // Photos/voice notes waiting for a text that says which machine and what's wrong, per sender.
  const pending = new Map(); // phone -> { items: [{ media, msgId, sender }], at, askedAt }

  function addPending(msg) {
    const now = Date.now();
    let p = pending.get(msg.senderPhone);
    if (!p || now - p.at > pendingMinutes * 60_000) p = { items: [], at: now, askedAt: 0 };
    p.items.push({ media: msg.media, msgId: msg.id, sender: msg.sender });
    p.at = now;
    pending.set(msg.senderPhone, p);
    if (now - p.askedAt < askEveryMinutes * 60_000) return false; // already asked recently
    p.askedAt = now;
    return true;
  }

  function flushPending(phone, ticketId) {
    const p = pending.get(phone);
    pending.delete(phone);
    if (!p || Date.now() - p.at > pendingMinutes * 60_000) return;
    for (const it of p.items) {
      attachMedia(ticketId, { media: it.media, sender: it.sender });
      store.linkMessage(it.msgId, ticketId);
    }
  }

  function remember(sender, text) {
    if (!text) return;
    recent.push({ sender, text: text.slice(0, 300) });
    while (recent.length > recentSize) recent.shift();
  }

  function activeTicket(id) {
    const t = id ? store.getTicket(id) : null;
    return t && t.status !== 'closed' && !t.deleted_at ? t : null;
  }

  function attachMedia(ticketId, msg) {
    if (!msg.media?.path) return;
    store.addEvent(ticketId, 'media', msg.sender, msg.media.kind === 'audio' ? '🎤 הודעה קולית' : '📷 תמונה', msg.media.path);
  }

  function closeTicket(ticket, author, note, msgId) {
    if (note) store.addEvent(ticket.id, 'update', author, note);
    const closed = store.updateTicket(ticket.id, { status: 'closed' }, author);
    store.linkMessage(msgId, ticket.id);
    const took = formatDuration(Date.parse(closed.closed_at) - Date.parse(closed.created_at));
    return ack(msgId, 'closed', ticket.id, `✅ קריאה #${ticket.id} נסגרה${ticket.machine ? ` (${ticket.machine})` : ''} · זמן טיפול: ${took}`);
  }

  /**
   * msg: { id, text, sender, senderPhone, quotedId, media: {kind, path} | null }
   * returns: array of { type: 'reply', text, quoteId, ticketId? } | { type: 'react', emoji, msgId }
   */
  async function handleMessage(msg) {
    const text = (msg.text || '').trim();
    const quotedTicket = store.ticketForMessage(msg.quotedId);
    const hashMatch = text.match(/#(\d{1,6})/);
    const hintedTicket = quotedTicket || (hashMatch ? Number(hashMatch[1]) : null);

    // 1. Media with no caption: attach to the replied ticket or the sender's latest one.
    if (!text) {
      if (!msg.media) return [];
      const target = activeTicket(quotedTicket) || store.lastTicketBy(msg.senderPhone, 15);
      if (!target) {
        // No ticket to attach to: keep it and ask the sender what and where.
        return addPending(msg) ? [{ type: 'reply', quoteId: msg.id, text: ASK_DETAILS(msg.media.kind) }] : [];
      }
      attachMedia(target.id, msg);
      store.linkMessage(msg.id, target.id);
      return [{ type: 'react', emoji: '📎', msgId: msg.id }];
    }

    // 2. Deterministic commands. In Hebrew the "!" often lands at the end ("קריאות!"), and the
    //    one-word commands also work without it ("קריאות"). "פתוחות" is kept as an alias.
    let cmd = text.replace(/[\u200e\u200f\u202a-\u202e]/g, '').trim();
    if (!cmd.startsWith('!') && cmd.endsWith('!')) cmd = '!' + cmd.replace(/!+$/, '').trim();
    if (/^(קריאות|פתוחות|עזרה|הנחיות|דוח|עדיפות|עדיפויות)$/.test(cmd)) cmd = '!' + cmd;
    if (/^(עדיפות|עדיפויות)\s+[#\d]/.test(cmd)) cmd = '!' + cmd; // "עדיפות #12 1" also without "!"
    const pr = cmd.startsWith('!') ? priorityCommand(store, cmd.slice(1), msg.sender) : null;
    if (pr) {
      // The list goes privately to whoever asked; the group only sees a mark.
      return [{ type: 'private', text: pr.text }, { type: 'react', emoji: pr.changed ? '✅' : '📩', msgId: msg.id }];
    }
    if (/^!(דוח|report)(?=\s|$)/i.test(cmd)) return [{ type: 'report' }]; // the morning report, to the group, now
    if (/^!(קריאות|פתוחות|open)(?=\s|$)/i.test(cmd)) {
      const list = formatOpenList(store.openTickets(), { withHelp: true });
      // Default: send the list privately to whoever asked, and only mark 📩 in the group.
      return listReply === 'private'
        ? [{ type: 'private', text: list }, { type: 'react', emoji: '📩', msgId: msg.id }]
        : [{ type: 'reply', quoteId: msg.id, text: list }];
    }
    if (/^!(הנחיות|welcome)(?=\s|$)/i.test(cmd)) {
      return [{ type: 'reply', text: WELCOME_TEXT }];
    }
    if (/^!(עזרה|help)(?=\s|$)/i.test(cmd)) {
      return [{ type: 'reply', quoteId: msg.id, text: HELP_TEXT }];
    }
    const showCmd = cmd.match(/^!(?:קריאה|ticket)\s*#?(\d+)/i);
    if (showCmd) {
      const t = store.getTicket(Number(showCmd[1]));
      if (!t || t.deleted_at) return [{ type: 'reply', quoteId: msg.id, text: `לא נמצאה קריאה #${showCmd[1]}` }];
      const hist = store.events(t.id).slice(-8).map((e) => `• ${e.created_at.slice(5, 16).replace('T', ' ')} ${e.author}: ${e.text}`).join('\n');
      return [{ type: 'reply', quoteId: msg.id, ticketId: t.id, text: `${ticketShort(t)}\n${hist}` }];
    }
    const closeCmd = cmd.match(/^!(?:סגור|close)\s*#?(\d+)/i);
    if (closeCmd) {
      const t = activeTicket(Number(closeCmd[1]));
      if (!t) return [{ type: 'reply', quoteId: msg.id, text: `לא נמצאה קריאה פתוחה #${closeCmd[1]}` }];
      return [closeTicket(t, msg.sender, '', msg.id)];
    }

    // 3. Let Claude interpret the message.
    const decision = await classify({
      text: msg.media ? `${text} [מצורפת ${msg.media.kind === 'audio' ? 'הקלטה' : 'תמונה'}]` : text,
      sender: msg.sender,
      replyToTicket: activeTicket(hintedTicket)?.id || null,
      openTickets: store.openTickets(),
      recent,
    });
    remember(msg.sender, text);
    logger.info?.(`[agent] ${msg.sender}: "${text.slice(0, 60)}" -> ${decision.action} #${decision.ticket_id || '-'}`);

    // The reporter's own ticket from the last few minutes (for follow-up descriptions without Reply).
    const numbered = hasEquipmentNumber(text, decision.machine || '');
    const recentOwn = !hintedTicket && !numbered ? store.lastTicketBy(msg.senderPhone, followupMinutes) : null;

    if (decision.action === 'new_ticket' && !numbered) {
      if (recentOwn) return addDescription(recentOwn, msg, text, decision);
      // No machine / equipment number: don't open a ticket (kept in the "not recognised" list).
      store.addUnrecognized(text, msg.sender, !!msg.media);
      if (msg.media) return addPending(msg) ? [{ type: 'reply', quoteId: msg.id, text: ASK_DETAILS(msg.media.kind) }] : [];
      return [];
    }

    if (decision.action === 'ignore') {
      if (text.length >= 4) store.addUnrecognized(text, msg.sender, !!msg.media);
      // A photo with a caption that doesn't say machine/problem: ask, like a caption-less photo.
      if (msg.media) return addPending(msg) ? [{ type: 'reply', quoteId: msg.id, text: ASK_DETAILS(msg.media.kind) }] : [];
      return [];
    }

    if (decision.action === 'query') {
      return decision.reply ? [{ type: 'reply', quoteId: msg.id, text: decision.reply }] : [];
    }

    if (decision.action === 'new_ticket') {
      const eq = detectEquipment(text, decision.machine || '');
      // "חור בתנור ב453": 453 is the machine, not a dryer number – the dryer of machine 453.
      const machineNo = (decision.machine || '').match(/\d{3}/)?.[0];
      if (['dryer', 'color', 'heater', 'chiller'].includes(eq.type) && eq.number && eq.number === machineNo && store.hasEquipmentList() && !store.findEquipment(eq.type, eq.number)) {
        eq.number = '';
      }
      // "תנור 705": 705 is the dryer's number, not an injection machine.
      const machine = ['dryer', 'color', 'heater', 'chiller'].includes(eq.type) && eq.number ? `${EQ_TYPES[eq.type]} ${eq.number}` : decision.machine;
      const t = store.createTicket({
        title: decision.title || text.slice(0, 80),
        machine,
        eqType: eq.type,
        eqNumber: eq.number,
        priority: decision.priority,
        assignee: decision.assignee,
        reporter: msg.sender,
        reporterPhone: msg.senderPhone,
        category: categorize(`${decision.title || ''} ${text}`, { eqType: eq.type, machine }),
      });
      store.setSourceMessage(t.id, msg.id);
      if (text !== t.title) store.addEvent(t.id, 'message', msg.sender, text);
      attachMedia(t.id, msg);
      flushPending(msg.senderPhone, t.id);
      store.linkMessage(msg.id, t.id);
      return [
        ack(
          msg.id,
          'open',
          t.id,
          `🆕 נפתחה קריאה #${t.id}\n` +
            `${t.machine ? `ציוד: ${t.machine}\n` : ''}` +
            `תקלה: ${t.title}\n` +
            `דחיפות: ${PRIORITY_ICON[t.priority]} ${PRIORITY_HE[t.priority]}` +
            `${t.assignee ? `\nאחראי: ${t.assignee}` : ''}\n` +
            `לעדכון/סגירה – ענו (Reply) להודעה זו.`
        ),
      ];
    }

    // update / status_change / close need an existing active ticket.
    const ticket = activeTicket(decision.ticket_id) || activeTicket(hintedTicket) || recentOwn;
    if (!ticket) {
      logger.warn?.(`[agent] ${decision.action} without a matching open ticket – skipped`);
      return [];
    }
    attachMedia(ticket.id, msg);
    flushPending(msg.senderPhone, ticket.id);

    if (decision.action === 'close') {
      return [closeTicket(ticket, msg.sender, decision.note || text, msg.id)];
    }

    store.addEvent(ticket.id, 'update', msg.sender, decision.note || text);
    store.linkMessage(msg.id, ticket.id);

    if (decision.action === 'status_change') {
      const updated = store.updateTicket(
        ticket.id,
        { status: decision.new_status || 'in_progress', assignee: decision.assignee || undefined },
        msg.sender
      );
      return [
        ack(msg.id, updated.status, ticket.id, `🔧 קריאה #${ticket.id} → ${STATUS_HE[updated.status]}${updated.assignee ? ` · ${updated.assignee}` : ''}`),
      ];
    }

    // plain update
    if (decision.assignee) store.updateTicket(ticket.id, { assignee: decision.assignee }, msg.sender);
    return [{ type: 'react', emoji: '👍', msgId: msg.id }];
  }

  /**
   * A group message was deleted for everyone. If it opened a ticket, the ticket is deleted
   * (soft – restorable in the dashboard); if it was an update, a note is added.
   */
  function handleRevoke(msgId) {
    const opened = store.ticketBySourceMessage(msgId);
    if (opened) {
      if (!opened.deleted_at) store.deleteTicket(opened.id, 'וואטסאפ', 'ההודעה שפתחה את הקריאה נמחקה בקבוצה');
      return { deleted: opened.id };
    }
    const linked = store.ticketForMessage(msgId);
    if (linked) store.addEvent(linked, 'note', 'וואטסאפ', 'הודעת עדכון נמחקה בקבוצה');
    return { noted: linked || null };
  }

  return { handleMessage, handleRevoke };
}
