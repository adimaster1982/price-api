// Scheduled messages: the morning report to the group and escalations to managers.
//
// Instead of firing at an exact second (which is missed when Android puts the phone to
// sleep), a check runs every 30 seconds: once it is past the report time on a work day and
// today's report has not been sent yet, it is sent – late if the phone was asleep, and retried
// while WhatsApp is disconnected. The "sent today" mark is stored, so a restart does not resend.
// Nothing scheduled is sent on Friday and Saturday.
import { formatOpenList, formatDuration, ticketShort } from './agent.js';

export function buildDailySummary(store) {
  const open = store.openTickets();
  const s = store.stats(1);
  const lines = [`☀️ דוח בוקר – אחזקה`];
  lines.push(`ב-24 שעות אחרונות: נפתחו ${s.opened} · נסגרו ${s.closed}` + (s.mttrHours != null ? ` · זמן טיפול ממוצע ${formatDuration(s.mttrHours * 3_600_000)}` : ''));
  lines.push('');
  lines.push(formatOpenList(open, { withHelp: true }));
  return lines.join('\n');
}

/** The private priority report (e.g. to the maintenance manager). */
export function buildPriorityReport(store, time = '') {
  const open = store.openTickets();
  if (!open.length) return null; // nothing to report – no message
  const lines = [`📋 קריאות פתוחות לפי עדיפות (${open.length})${time ? ` · ${time}` : ''}`, ''];
  for (const t of open) lines.push(`${t.order}. ${ticketShort(t)}`);
  lines.push('', 'לשינוי עדיפות: לוח הבקרה ← קריאה ← עדיפות');
  return lines.join('\n');
}

/**
 * Which report slot is due now? Slots every `everyHours` from `startMin` up to `endMin`
 * (e.g. 08:00, 10:00 … 16:00 for 08:00–17:00 every 2h), work days only.
 * Returns the slot key ("2026-12-09 10:00") or null.
 */
export function prioritySlotDue({ parts, startMin, endMin, everyHours, lastSlot }) {
  if (startMin == null || endMin == null || !isWorkDay(parts.weekday)) return null;
  if (parts.minutes < startMin || parts.minutes >= endMin) return null;
  const step = everyHours * 60;
  const slotMin = startMin + Math.floor((parts.minutes - startMin) / step) * step;
  if (parts.minutes - slotMin >= 60) return null; // more than an hour late (phone asleep) – skip to the next slot
  const hhmm = `${String(Math.floor(slotMin / 60)).padStart(2, '0')}:${String(slotMin % 60).padStart(2, '0')}`;
  const key = `${parts.day} ${hhmm}`;
  return key === lastSlot ? null : key;
}

export function findEscalations(store, { urgentHours, normalHours, now = Date.now() }) {
  return store.openTickets().filter((t) => {
    if (t.escalated_at || t.priority === 'low') return false;
    const limit = (t.priority === 'urgent' ? urgentHours : normalHours) * 3_600_000;
    return now - Date.parse(t.created_at) >= limit;
  });
}

/** Local date/time parts in the factory's time zone (falls back to the phone's clock). */
export function localParts(timezone, date = new Date()) {
  try {
    const f = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23',
    });
    const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
    const weekday = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday];
    return { day: `${p.year}-${p.month}-${p.day}`, weekday, minutes: Number(p.hour) * 60 + Number(p.minute) };
  } catch {
    const pad = (n) => String(n).padStart(2, '0');
    return {
      day: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
      weekday: date.getDay(),
      minutes: date.getHours() * 60 + date.getMinutes(),
    };
  }
}

/** "08:00" -> 480; "off" / invalid -> null */
export function parseTime(s) {
  const m = String(s || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

export const isWorkDay = (weekday) => weekday >= 0 && weekday <= 4; // Sunday–Thursday

/**
 * Should the morning report go out now?
 * Due from the report time until `latestMinutes` (default 4 hours later), once per work day.
 */
export function reportDue({ parts, reportMinutes, lastSentDay, latestMinutes = 240 }) {
  if (reportMinutes == null || !isWorkDay(parts.weekday)) return false;
  if (lastSentDay === parts.day) return false;
  return parts.minutes >= reportMinutes && parts.minutes < reportMinutes + latestMinutes;
}

export function startScheduler({ store, config, wa, getGroupId, logger = console, intervalMs = 30_000 }) {
  const reportMinutes = parseTime(config.morningReport);
  if (config.priorityReportPhones?.length) {
    logger.info(`[schedule] priority report: Sun–Thu every ${config.priorityReportEveryHours}h ${config.priorityReportStart}–${config.priorityReportEnd} to ${config.priorityReportPhones.join(', ')}`);
  }
  logger.info(
    reportMinutes == null
      ? '[schedule] morning report: off'
      : `[schedule] morning report: Sun–Thu ${config.morningReport} to the group (no scheduled messages on Fri/Sat)`
  );

  let lastNotConnectedLog = 0;
  async function tick() {
    const parts = localParts(config.timezone);

    // Morning report.
    if (reportDue({ parts, reportMinutes, lastSentDay: store.getSetting('morning_report_day') })) {
      const groupId = getGroupId();
      if (!groupId) return;
      if (!wa.state.connected) {
        if (Date.now() - lastNotConnectedLog > 10 * 60_000) {
          logger.warn('[schedule] morning report waiting: WhatsApp is not connected');
          lastNotConnectedLog = Date.now();
        }
      } else {
        try {
          await wa.sendText(groupId, buildDailySummary(store));
          store.setSetting('morning_report_day', parts.day);
          store.setSetting('morning_report_at', new Date().toISOString());
          logger.info(`[schedule] morning report sent (${parts.day})`);
        } catch (e) {
          logger.error('[schedule] morning report failed, will retry:', e.message);
        }
      }
    }

    // Priority report to the maintenance manager(s), privately.
    const slot = prioritySlotDue({
      parts,
      startMin: parseTime(config.priorityReportStart),
      endMin: parseTime(config.priorityReportEnd),
      everyHours: config.priorityReportEveryHours,
      lastSlot: store.getSetting('priority_report_slot'),
    });
    if (slot && config.priorityReportPhones.length && wa.state.connected) {
      const text = buildPriorityReport(store, slot.slice(11));
      try {
        if (text) for (const phone of config.priorityReportPhones) await wa.sendText(`${phone}@s.whatsapp.net`, text);
        store.setSetting('priority_report_slot', slot);
        if (text) logger.info(`[schedule] priority report sent (${slot})`);
      } catch (e) {
        logger.error('[schedule] priority report failed, will retry:', e.message);
      }
    }

    // Escalations to managers – work days only, every 30 minutes at most.
    const lastEsc = Number(store.getSetting('escalation_check_at', '0'));
    if (config.managerPhones.length && isWorkDay(parts.weekday) && wa.state.connected && Date.now() - lastEsc >= 30 * 60_000) {
      store.setSetting('escalation_check_at', String(Date.now()));
      const due = findEscalations(store, { urgentHours: config.urgentEscalateHours, normalHours: config.normalEscalateHours });
      for (const t of due) {
        const text = `⚠️ הסלמה: קריאה פתוחה מעל הזמן המוגדר\n${ticketShort(t)}` + (config.publicUrl ? `\n${config.publicUrl}` : '');
        try {
          for (const phone of config.managerPhones) await wa.sendText(`${phone}@s.whatsapp.net`, text);
          store.markEscalated(t.id);
        } catch (e) {
          logger.error('[schedule] escalation failed', e.message);
        }
      }
    }
  }

  const timer = setInterval(() => tick().catch((e) => logger.error('[schedule] tick failed', e)), intervalMs);
  setTimeout(() => tick().catch(() => {}), 5_000);
  return { stop: () => clearInterval(timer), tick };
}
