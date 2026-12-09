import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { priorityCommand, privateCommand, createAgent } from '../src/agent.js';
import { createRulesClassifier } from '../src/rules-classifier.js';

test('handling priority: manual first (1 = first), then urgent, then oldest; inserting shifts others', () => {
  const store = openDb(':memory:');
  const a = store.createTicket({ title: 'a', machine: 'מכונה 111' });
  const b = store.createTicket({ title: 'b', machine: 'מכונה 222', priority: 'urgent' });
  const c = store.createTicket({ title: 'c', machine: 'מכונה 333' });
  assert.deepEqual(store.openTickets().map((t) => [t.title, t.order]), [['b', 1], ['a', 2], ['c', 3]], 'automatic: urgent first');
  store.setRank(c.id, 1, 'x');
  assert.deepEqual(store.openTickets().map((t) => t.title), ['c', 'b', 'a']);
  assert.deepEqual(store.openTickets().map((t) => [t.title, t.rank]), [['c', 1], ['b', 2], ['a', 3]], 'the whole order is locked in');
  store.setRank(a.id, 2, 'x');
  assert.deepEqual(store.openTickets().map((t) => [t.title, t.rank]), [['c', 1], ['a', 2], ['b', 3]], 'moved exactly to 2 (▲ from 3)');
  const d = store.createTicket({ title: 'd', machine: 'מכונה 444', priority: 'urgent' });
  assert.deepEqual(store.openTickets().map((t) => t.title), ['c', 'a', 'b', 'd'], 'a new ticket waits at the bottom until ranked');
  store.setRank(a.id, null, 'x');
  assert.deepEqual(store.openTickets().map((t) => [t.title, t.rank]), [['c', 1], ['b', 2], ['d', null], ['a', null]], 'back to automatic');
  store.updateTicket(d.id, { status: 'closed' }, 'x');
  store.updateTicket(c.id, { status: 'closed' }, 'x');
});

test('"עדיפות": compact list privately; "עדיפות #12 1 #15 2" sets priorities from WhatsApp', async () => {
  const store = openDb(':memory:');
  store.createTicket({ title: '339 מפילה מוצרים', machine: 'מכונה 339' });
  store.createTicket({ title: 'תקלה בשסתום 447', machine: 'מכונה 447', priority: 'urgent' });
  store.createTicket({ title: 'תנור 705 לא מחמם', machine: 'מייבש 705', eq_number: '705' });
  const agent = createAgent({ store, classify: createRulesClassifier(), logger: { info() {}, warn() {}, error() {} } });
  const m = (id, text) => ({ id, text, sender: 'ארתור', senderPhone: '1', quotedId: null, media: null });

  const [list, mark] = await agent.handleMessage(m('a', 'עדיפות'));
  assert.equal(list.type, 'private'); assert.equal(mark.emoji, '📩');
  const lines = list.text.split('\n');
  assert.match(lines[0], /עדיפויות \(3\)/);
  assert.match(lines[1], /^1\. #2 🔴447 /, 'urgent first, compact: no "מכונה"');
  assert.ok(lines.slice(1, 4).every((l) => l.length <= 70), 'compact lines');

  const [after, ok] = await agent.handleMessage(m('b', 'עדיפות #3 1 #1 2'));
  assert.equal(ok.emoji, '✅');
  assert.deepEqual(store.openTickets().map((t) => t.id), [3, 1, 2], '3 first, 1 second, the rest after');
  assert.match(after.text, /^📋[\s\S]*\n1\. #3 /);
  assert.match(store.events(3).at(-1).text, /עדיפות: 1/);
  assert.equal(store.events(3).at(-1).author, 'ארתור');

  assert.deepEqual((await agent.handleMessage(m('c', 'עדיפות #3 0')))[1].emoji, '✅');
  assert.equal(store.getTicket(3).rank, null, '0 = back to automatic');
  assert.match(priorityCommand(store, 'עדיפות 99 1', 'x').text, /אין קריאה פתוחה #99/);
  assert.match(priorityCommand(store, 'עדיפות 3', 'x').text, /בזוגות/);
  assert.match(privateCommand(store, 'עדיפות!', 'x'), /עדיפויות/, 'works in a private chat too');
  assert.equal(priorityCommand(store, 'קריאות', 'x'), null);
});

test('priority changes are posted to the group once, after the changes stop', async () => {
  const { createPriorityBroadcast } = await import('../src/agent.js');
  const store = openDb(':memory:');
  const a = store.createTicket({ title: 'a', machine: 'מכונה 111' });
  const b = store.createTicket({ title: 'b', machine: 'מכונה 222' });
  const sent = [];
  store.onRankChange = createPriorityBroadcast({ store, delayMs: 50, send: async (t) => sent.push(t) });
  store.setRank(b.id, 1, 'לוח בקרה (arthur)');
  store.setRank(a.id, 1, 'לוח בקרה (arthur)');
  store.setRank(b.id, 1, 'דני');
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(sent.length, 1, 'one message for three quick changes');
  assert.match(sent[0], /^🔄 העדיפויות עודכנו \(arthur, דני\)\n📋 עדיפויות \(2\)\n1\. #2 /);
});
