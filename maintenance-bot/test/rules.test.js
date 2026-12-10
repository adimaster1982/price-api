import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRulesClassifier, extractMachine } from '../src/rules-classifier.js';
import { openDb } from '../src/db.js';
import { createAgent } from '../src/agent.js';

const classify = createRulesClassifier();
const open = [
  { id: 4, machine: 'מכונה 7', title: 'דליפת שמן', status: 'open', priority: 'urgent', assignee: '', created_at: new Date().toISOString() },
  { id: 5, machine: "צ'ילר 2", title: 'לא מקרר', status: 'open', priority: 'normal', assignee: '', created_at: new Date().toISOString() },
];
const c = (text, extra = {}) => classify({ text, sender: 'דני', replyToTicket: null, openTickets: open, recent: [], ...extra });

test('machine extraction', () => {
  assert.equal(extractMachine('מכונה 12 עצרה'), 'מכונה 12');
  assert.equal(extractMachine("מכ' 3 דולפת"), 'מכונה 3');
  assert.equal(extractMachine('Engel 4 alarm'), 'Engel 4');
  assert.equal(extractMachine("הצ'ילר 2 לא מקרר"), "צ'ילר 2");
  assert.equal(extractMachine('שלום לכולם'), '');
});

test('new tickets and priority', async () => {
  let d = await c('מכונה 12 עצרה, דולף מים מהתבנית');
  assert.equal(d.action, 'new_ticket'); assert.equal(d.priority, 'urgent'); assert.equal(d.machine, 'מכונה 12');
  d = await c('נורה שרופה באולם B, לא דחוף');
  assert.equal(d.action, 'new_ticket'); assert.equal(d.priority, 'low');
  d = await c('הרובוט במכונה 9 לא תופס מוצר');
  assert.equal(d.action, 'new_ticket'); assert.equal(d.priority, 'normal');
});

test('chit-chat is ignored', async () => {
  for (const t of ['בוקר טוב', 'תודה רבה!', 'מי מגיע מחר למשמרת?']) assert.equal((await c(t)).action, 'ignore', t);
});

test('replies map to update / status / close', async () => {
  assert.equal((await c('תוקן', { replyToTicket: 4 })).action, 'close');
  assert.equal((await c('עדיין לא תוקן', { replyToTicket: 4 })).action, 'update');
  const w = await c('הזמנתי אטם מהספק', { replyToTicket: 4 });
  assert.equal(w.action, 'status_change'); assert.equal(w.new_status, 'waiting_parts'); assert.equal(w.assignee, 'דני');
  const p = await c('אני בדרך', { replyToTicket: 4 });
  assert.equal(p.new_status, 'in_progress'); assert.equal(p.assignee, 'דני');
  assert.equal((await c('החלפתי את הצינור', { replyToTicket: 4 })).action, 'update');
});

test('machine name links to the open ticket without a reply', async () => {
  const d = await c('מכונה 7 תוקנה וחזרה לעבוד');
  assert.equal(d.action, 'close'); assert.equal(d.ticket_id, 4);
  const e = await c('תקלה נוספת במכונה 7 - המסוע נתקע');
  assert.equal(e.action, 'new_ticket');
});

test('reply about a different machine fault opens a new ticket', async () => {
  const d = await c('מכונה 3 גם עצרה', { replyToTicket: 4 });
  assert.equal(d.action, 'new_ticket');
});

test('queries answer from the open list', async () => {
  const d = await c('מה פתוח על מכונה 7?');
  assert.equal(d.action, 'query'); assert.match(d.reply, /#4/); assert.doesNotMatch(d.reply, /#5/);
});

test('end to end with the agent, offline', async () => {
  const store = openDb(':memory:');
  const agent = createAgent({ store, classify, logger: { info() {}, warn() {}, error() {} }, feedback: 'messages' });
  const m = (id, text, q = null) => ({ id, text, sender: 'יוסי', senderPhone: '1', quotedId: q, media: null });
  const [a] = await agent.handleMessage(m('1', 'מכונה 7 דולפת שמן, עצרה ייצור'));
  assert.match(a.text, /נפתחה קריאה #1/);
  store.linkMessage('bot', 1);
  await agent.handleMessage(m('2', 'הזמנתי אטם', 'bot'));
  assert.equal(store.getTicket(1).status, 'waiting_parts');
  const [b] = await agent.handleMessage(m('3', '!קריאה 1'));
  assert.match(b.text, /הזמנתי אטם/);
  await agent.handleMessage(m('4', 'תוקן', 'bot'));
  assert.equal(store.getTicket(1).status, 'closed');
});

test('injection-molding robot terms and photo reports open tickets', async () => {
  const d = await c('מכונה 111 רנרים נופלים [מצורפת תמונה]');
  assert.equal(d.action, 'new_ticket');
  assert.equal(d.machine, 'מכונה 111');
  assert.match(d.title, /^רובוט – מכונה 111 רנרים נופלים$/);
  assert.equal((await c('הספרו לא יורד במכונה 14')).action, 'new_ticket');
  const photo = await c('מכונה 22 [מצורפת תמונה]');
  assert.equal(photo.action, 'new_ticket');
  assert.equal((await c('מכונה 22 עובדת יפה היום')).action, 'ignore');
});

test('real messages from the factory group', async () => {
  const cases = [
    ['111 רנרים במוצרים', 'new_ticket', 'מכונה 111', /^רובוט – /],
    ['תבדקו בבקשה 339 מפילה מוצרים', 'new_ticket', 'מכונה 339', /^רובוט – /],
    ['תקלה בשסתום 447 מכונה נעצרת פעם שניה', 'new_ticket', 'מכונה 447', /שסתום/],
    ['459 מפיל מוצרים', 'new_ticket', 'מכונה 459', /^רובוט – /],
    ['444 נזילות יטופל לאחר הורדת תבנית.', 'new_ticket', 'מכונה 444', /נזילות/],
    ['אין שעון אוויר לVG ב667. בבקשה לשים שעון.', 'new_ticket', 'מכונה 667', /שעון/],
    ['יבשן לא תקין ממכונה 460.', 'new_ticket', 'מכונה 460', /יבשן/],
  ];
  for (const [text, action, machine, title] of cases) {
    const d = await classify({ text, sender: 'x', replyToTicket: null, openTickets: [], recent: [] });
    assert.equal(d.action, action, text);
    assert.equal(d.machine, machine, text);
    assert.match(d.title, title, text);
  }
  assert.equal((await c('124 + 555 נבדקו יבשנים . 2 היחידות עובדות במעקב')).action, 'ignore');
  assert.equal((await c('אין בעיה, תודה')).action, 'ignore');
});

test('status note about machines with an open ticket becomes an update, "will be handled" does not close', async () => {
  const tickets = [{ id: 9, machine: 'מכונה 124', title: 'יבשן', status: 'open', priority: 'normal', assignee: '', created_at: new Date().toISOString() }];
  const d = await classify({ text: '124 + 555 נבדקו יבשנים . 2 היחידות עובדות במעקב', sender: 'x', openTickets: tickets, recent: [] });
  assert.equal(d.action, 'update'); assert.equal(d.ticket_id, 9);
  const e = await classify({ text: 'יטופל אחרי הורדת תבנית', sender: 'x', replyToTicket: 9, openTickets: tickets, recent: [] });
  assert.equal(e.action, 'update');
});

test('bare machine numbers are exactly 3 digits', () => {
  assert.equal(extractMachine('339 מפילה מוצרים'), 'מכונה 339');
  assert.equal(extractMachine('12 מוצרים נפלו'), '');
  assert.equal(extractMachine('1234 נתקע'), '');
});

test('waiting-for and work requests on a machine open a ticket', async () => {
  const a = await c('444 ממתינה לרובוט');
  assert.equal(a.action, 'new_ticket'); assert.equal(a.machine, 'מכונה 444'); assert.match(a.title, /רובוט/);
  const b = await c('מכונה 333 לעשות רובוט\nתודה.');
  assert.equal(b.action, 'new_ticket'); assert.equal(b.machine, 'מכונה 333');
  // With an open ticket on the machine, "waiting for" is a status change, not a new ticket.
  const open444 = [{ id: 7, machine: 'מכונה 444', title: 'נזילה', status: 'open', priority: 'normal', assignee: '', created_at: new Date().toISOString() }];
  const d = await classify({ text: '444 ממתינה לרובוט', sender: 'x', openTickets: open444, recent: [] });
  assert.equal(d.action, 'status_change'); assert.equal(d.ticket_id, 7); assert.equal(d.new_status, 'waiting_parts');
  // Still nothing without a machine number.
  assert.equal((await c('צריך לעשות סדר במחסן')).action, 'ignore');
});

test('English fault messages (copied from the machine screen)', async () => {
  const { categorize } = await import('../src/categories.js');
  const d = await c('ב554 control card 2 defective');
  assert.equal(d.action, 'new_ticket'); assert.equal(d.machine, 'מכונה 554');
  assert.equal(categorize('ב554 control card 2 defective'), 'control');
  assert.equal((await c('339 hydraulic oil leak')).action, 'new_ticket');
  assert.equal(categorize('339 hydraulic oil leak'), 'hydraulic');
  assert.equal((await c('447 thermocouple zone 3 error')).action, 'new_ticket');
  assert.equal((await c('good morning')).action, 'ignore');
});

test('"does not …" faults; a negated closing word never closes a ticket', async () => {
  for (const t of ['תנור 601/602לא נכנס לעבודה', 'תנור 703\nלא נכנס לעבודה', '223 לא נסגרת תבנית']) {
    assert.equal((await c(t)).action, 'new_ticket', t);
  }
  const open223 = [{ id: 9, machine: 'מכונה 223', title: 'רעש', status: 'open', priority: 'normal', assignee: '', created_at: new Date().toISOString() }];
  const d = await classify({ text: '223 לא נסגרת תבנית', sender: 'x', openTickets: open223, recent: [] });
  assert.notEqual(d.action, 'close');
  const e = await classify({ text: '223 עדיין לא נסגר', sender: 'x', openTickets: open223, recent: [] });
  assert.notEqual(e.action, 'close');
  const f = await classify({ text: '223 תוקן', sender: 'x', openTickets: open223, recent: [] });
  assert.equal(f.action, 'close', 'a real closing still works');
});

test('"waiting for" in every form ("ממתין" ends with a final nun)', async () => {
  for (const t of ['122 ממתין לרובוט תודה', '444 ממתינה לרובוט', '331 מחכה לחשמלאי', '228 ממתינים לתבנית']) {
    assert.equal((await c(t)).action, 'new_ticket', t);
  }
});

test('👍 is an acknowledgement, not a closing; ✅ and "תוקן" close', async () => {
  const open = [{ id: 3, machine: 'מכונה 447', title: 'שסתום', status: 'open', priority: 'normal', assignee: '', created_at: new Date().toISOString() }];
  const ask = (text) => classify({ text, sender: 'x', replyToTicket: 3, openTickets: open, recent: [] });
  assert.notEqual((await ask('👍')).action, 'close');
  assert.equal((await ask('✅')).action, 'close');
  assert.equal((await ask('תוקן')).action, 'close');
});

test('setup requests ("סטאפ", "סט\"פ") open a setup ticket; "רובט" is a robot', async () => {
  const { categorize } = await import('../src/categories.js');
  const { detectEquipment } = await import('../src/equipment.js');
  for (const t of ['449 סטאפ רובט  תודה', '454 סט"פ רובוט']) {
    const d = await c(t);
    assert.equal(d.action, 'new_ticket', t);
    assert.equal(categorize(t), 'setup', t);
    assert.equal(detectEquipment(t, d.machine).type, 'robot', t);
  }
  assert.equal(categorize('444 נזילות יטופל לאחר הורדת תבנית'), 'mold', 'a leak is still a mold fault');
});

test('a different kind of fault on the same machine opens its own ticket', async () => {
  const { categorize } = await import('../src/categories.js');
  const a = '460 נזלת שמן';
  assert.equal((await c(a)).action, 'new_ticket', '"נזלת" is a leak');
  const open = [{ id: 5, machine: 'מכונה 460', title: a, status: 'open', priority: 'normal', assignee: '', eq_type: 'injection', eq_number: '460', category: categorize(a), created_at: new Date().toISOString() }];
  const ask = (text, extra = {}) => classify({ text, sender: 'y', replyToTicket: null, openTickets: open, recent: [], ...extra });
  assert.equal((await ask('460 באחד השקעים יש פלאש\nתבדקו בבקשה')).action, 'new_ticket', 'flash ≠ oil leak');
  assert.equal((await ask('460 החלפתי אטם, עדיין נוזל שמן')).action, 'update', 'same kind -> update');
  assert.equal((await ask('460 ממתין לחלק')).action, 'status_change', 'status words stay updates');
  assert.equal((await ask('460 תוקן')).action, 'close');
  assert.equal((await ask('יש גם פלאש', { replyToTicket: 5 })).action, 'update', 'a Reply stays on its ticket');
});

test('Matics (shop-floor system): a ticket, never in the metrics, removed from history when closed', async () => {
  const { openDb } = await import('../src/db.js');
  const { createAgent } = await import('../src/agent.js');
  const { analyze } = await import('../src/analysis.js');
  const store = openDb(':memory:');
  const agent = createAgent({ store, classify, logger: { info() {}, warn() {}, error() {} } });
  const m = (id, text, quotedId = null) => ({ id, text, sender: 'x', senderPhone: '1', quotedId, media: null });
  await agent.handleMessage(m('1', 'מכונה 227 מטיקס לא סופר כמות מוצרים'));
  const t = store.getTicket(1);
  assert.ok(t, 'ticket opened'); assert.equal(t.category, 'mes'); assert.equal(t.machine, 'מכונה 227');
  await agent.handleMessage(m('2', '227 נזילת שמן'));
  assert.equal(store.openTickets().length, 2, 'a real fault on the same machine is separate');
  const a = analyze(store.ticketsSince('2000-01-01'), { days: 30, level: 'machine' });
  assert.equal(a.total.failures, 1, 'Matics not counted');
  assert.equal(store.stats(30).opened, 1);
  await agent.handleMessage(m('3', 'תוקן', '1'));
  assert.ok(store.getTicket(1).deleted_at, 'removed from history after closing');
  assert.equal(store.listTickets({ status: 'deleted' })[0].id, 1, 'restorable');
});
