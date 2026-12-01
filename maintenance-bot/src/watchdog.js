// Self-healing when WhatsApp stays disconnected:
//  - after ALERT_AFTER_MIN: an SMS to the managers (WhatsApp is down, so SMS from the bot's SIM)
//  - after RESTART_AFTER_MIN: the process exits; start-android.sh pulls the latest code
//    (fixes pushed to GitHub), reinstalls dependencies if they changed, and starts again
//  - logged out (needs a new QR): an SMS right away – this one needs a person
//  - back online after an alert: an SMS that it recovered
import { execFile } from 'node:child_process';

/** Pure decision for one check. Returns the actions to take. */
export function watchdogStep(s, { now, connected, loggedOut, uptimeMs, alertAfterMs, restartAfterMs }) {
  const actions = [];
  if (connected) {
    if (s.alerted) actions.push('sms-recovered');
    return { state: { downSince: null, alerted: false, loggedOutAlerted: false }, actions };
  }
  const downSince = s.downSince ?? now;
  const next = { ...s, downSince };
  if (loggedOut && !s.loggedOutAlerted) {
    actions.push('sms-logged-out');
    next.loggedOutAlerted = true;
    next.alerted = true;
  }
  if (!loggedOut && !s.alerted && now - downSince >= alertAfterMs) {
    actions.push('sms-down');
    next.alerted = true;
  }
  // Restarting does not help when a new QR is needed; otherwise restart (and update) once in a while.
  if (!loggedOut && now - downSince >= restartAfterMs && uptimeMs >= restartAfterMs) actions.push('restart');
  return { state: next, actions };
}

export function sendSms(phones, text, logger = console) {
  if (!phones.length) return;
  // Local numbers for the Android SMS app: 9725XXXXXXXX -> 05XXXXXXXX
  const local = phones.map((p) => (p.startsWith('972') ? `0${p.slice(3)}` : p));
  execFile('termux-sms-send', ['-n', local.join(','), text], { timeout: 30_000 }, (err) => {
    if (err?.code === 'ENOENT') logger.warn('[watchdog] SMS alerts need Termux:API (app + "pkg install termux-api")');
    else if (err) logger.warn('[watchdog] SMS failed:', err.message);
    else logger.info(`[watchdog] SMS sent to ${local.join(', ')}`);
  });
}

export function startWatchdog({ wa, config, logger = console, intervalMs = 60_000, exit = (c) => process.exit(c) }) {
  let state = { downSince: null, alerted: false, loggedOutAlerted: false };
  const started = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    const r = watchdogStep(state, {
      now,
      connected: wa.state.connected,
      loggedOut: wa.state.loggedOut,
      uptimeMs: now - started,
      alertAfterMs: config.alertAfterMin * 60_000,
      restartAfterMs: config.restartAfterMin * 60_000,
    });
    state = r.state;
    const phones = config.alertPhones;
    const mins = state.downSince ? Math.round((now - state.downSince) / 60_000) : 0;
    for (const a of r.actions) {
      if (a === 'sms-down') sendSms(phones, `בוט האחזקה: וואטסאפ מנותק כבר ${mins} דקות. הבוט מנסה להתחבר מחדש ויתעדכן אוטומטית.`, logger);
      if (a === 'sms-logged-out') sendSms(phones, 'בוט האחזקה: וואטסאפ ניתק את הבוט (נדרש קישור מחדש). יש לסרוק QR בלוח הבקרה בטלפון של הבוט.', logger);
      if (a === 'sms-recovered') sendSms(phones, 'בוט האחזקה: החיבור לוואטסאפ חזר ✅', logger);
      if (a === 'restart') {
        logger.warn(`[watchdog] WhatsApp down for ${mins} min – restarting to update and reconnect`);
        clearInterval(timer);
        setTimeout(() => exit(75), 500);
      }
    }
  }, intervalMs);
  return { stop: () => clearInterval(timer) };
}
