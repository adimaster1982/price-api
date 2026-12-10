import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createFacilityAgent, formatFacilityList, isFacilityListCommand } from '../src/facility-agent.js';

const setup = () => {
  const store = openDb(':memory:');
  const notified = [];
  store.facility.onClosed = (t) => notified.push(t.id);
  return { store, notified, handle: createFacilityAgent({ facility: store.facility }) };
};
const pm = (id, text, extra = {}) => ({ id, text, sender: 'דנה', jid: '9725@s.whatsapp.net', quotedId: null, media: null, ...extra });

test('a private message opens a separate general fault, not a machine ticket', () => {
  const { store, handle } = setup();
  const [r] = handle(pm('1', 'המזגן בחדר האוכל לא מקרר'));
  assert.match(r.text, /נפתחה תקלה ת-1/);
  assert.equal(r.linkTicket, 1);
  const t = store.facility.get(1);
  assert.equal(t.category, 'ac'); assert.equal(t.reporter, 'דנה');
  assert.equal(store.listTickets().length, 0, 'not in the machine tickets');
  assert.equal(store.openTickets().length, 0);
});

test('follow-up details, replies, photos, closing by the reporter, chit-chat', () => {
  const { store, handle, notified } = setup();
  handle(pm('1', 'יש נזילה'));
  const [q] = handle(pm('2', 'בשירותים בקומה 2'));
  assert.match(q.text, /נפתחה תקלה ת-2[\s\S]*המשך של ת-1[\s\S]*ענו \*2\*/, 'asks whether it is the same fault');
  assert.match(handle(pm('2b', '2'))[0].text, /צורף ל-ת-1/);
  assert.match(store.facility.get(1).title, /יש נזילה – בשירותים בקומה 2/);
  assert.ok(store.facility.get(2).deleted_at, 'the duplicate is removed');
  assert.equal(store.facility.get(1).category, 'plumbing');
  store.facility.linkMessage('bot1', 1);
  handle(pm('3', '', { media: { kind: 'image', path: '3.jpg' }, quotedId: 'bot1' }));
  assert.ok(store.facility.events(1).some((e) => e.media_path === '3.jpg'));
  assert.deepEqual(handle(pm('4', 'תודה!')), []);
  assert.equal(handle(pm('5', 'תוקן', { quotedId: 'bot1' }))[0].emoji, '✅');
  assert.equal(store.facility.get(1).status, 'closed');
  assert.deepEqual(notified, [1], 'the reporter is told');
});

test('photo first, then the description; "תקלות" lists open general faults', () => {
  const { store, handle } = setup();
  const [ask] = handle(pm('1', '', { media: { kind: 'image', path: '1.jpg' } }));
  assert.match(ask.text, /מה התקלה ואיפה/);
  handle(pm('2', 'דלת היציאה למחסן לא נסגרת'));
  const t = store.facility.get(1);
  assert.equal(t.category, 'building');
  assert.ok(store.facility.events(1).some((e) => e.media_path === '1.jpg'));
  assert.ok(isFacilityListCommand('תקלות!'));
  const [list] = handle(pm('3', 'תקלות', { jid: 'other@s.whatsapp.net' }));
  assert.match(list.text, /תקלות כלליות פתוחות \(1\)\n1\. ת-1 דלת היציאה/);
  assert.equal(formatFacilityList([]), '✅ אין תקלות כלליות פתוחות.');
});

test('every new general fault is sent to the facility manager, with the follow-up details', async () => {
  const { createNewFaultNotifier } = await import('../src/facility-agent.js');
  const { store, handle } = setup();
  const sent = [];
  store.facility.onCreated = createNewFaultNotifier({ facility: store.facility, phones: ['972586467212'], delayMs: 40, send: async (jid, text) => sent.push([jid, text]) });
  handle(pm('1', 'יש נזילה'));
  handle(pm('2', 'בשירותים בקומה 2'));
  handle(pm('2b', '2')); // same fault -> merged before the notice
  handle(pm('3', 'המזגן לא עובד', { jid: 'x@s.whatsapp.net' }));
  store.facility.remove(3, 'x'); // cancelled before the notice – not sent
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], '972586467212@s.whatsapp.net');
  assert.match(sent[0][1], /נפתחה תקלה כללית ת-1\nיש נזילה – בשירותים בקומה 2\nדיווח: דנה/);
});

test('two different faults from the same person a few minutes apart stay separate', () => {
  const { store, handle } = setup();
  handle(pm('1', 'מלגזה היגש 7753 תקלה חוזרת , מלגזה בקושי זזה'));
  handle(pm('2', '', { media: { kind: 'image', path: '2.jpg' } }));
  const [r] = handle(pm('3', 'דלת כניסה ויציאה ספקים/נהגים *במחסן* לא נסגרת - תקלה דחופה (לפי כללי בטיחות נתב״ג חייבת להיות סגורה + קודן)'));
  assert.match(r.text, /נפתחה תקלה ת-2/);
  handle(pm('4', '', { media: { kind: 'image', path: '4.jpg' } }));
  const [lift, door] = [store.facility.get(1), store.facility.get(2)];
  assert.equal(lift.category, 'vehicles'); assert.equal(door.category, 'building');
  assert.equal(door.priority, 'urgent', '"דחופה" is urgent');
  assert.doesNotMatch(lift.title, /דלת/);
  assert.ok(store.facility.events(1).some((e) => e.media_path === '2.jpg'), 'first photo -> forklift');
  assert.ok(store.facility.events(2).some((e) => e.media_path === '4.jpg'), 'second photo -> door');
});

test('a photo joins only within a minute; "1" keeps a new fault separate; no question after 10 minutes', () => {
  const { store, handle } = setup();
  handle(pm('1', 'יש נזילה'));
  store.facility.db.prepare('UPDATE f_tickets SET updated_at = ? WHERE id = 1').run(new Date(Date.now() - 120_000).toISOString());
  const [ask] = handle(pm('2', '', { media: { kind: 'image', path: '2.jpg' } }));
  assert.match(ask.text, /מה התקלה ואיפה/, 'a photo after 2 minutes is not attached automatically');
  const [r] = handle(pm('3', 'גם הכיור סתום'));
  assert.match(r.text, /ת-2[\s\S]*המשך של ת-1/);
  assert.match(handle(pm('4', 'חדשה'))[0].text, /ת-2 נשארת תקלה נפרדת/);
  store.facility.db.prepare('UPDATE f_tickets SET updated_at = ?').run(new Date(Date.now() - 11 * 60_000).toISOString());
  const [late] = handle(pm('5', 'נורה שרופה במשרד'));
  assert.doesNotMatch(late.text, /המשך של/);
});
