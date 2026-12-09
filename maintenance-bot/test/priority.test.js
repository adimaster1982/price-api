import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { prioritySlotDue, buildPriorityReport } from '../src/scheduler.js';

test('handling priority: manual first (1 = first), then urgent, then oldest; inserting shifts others', () => {
  const store = openDb(':memory:');
  const a = store.createTicket({ title: 'a', machine: 'מכונה 111' });
  const b = store.createTicket({ title: 'b', machine: 'מכונה 222', priority: 'urgent' });
  const c = store.createTicket({ title: 'c', machine: 'מכונה 333' });
  assert.deepEqual(store.openTickets().map((t) => [t.title, t.order]), [['b', 1], ['a', 2], ['c', 3]], 'automatic: urgent first');
  store.setRank(c.id, 1, 'x');
  assert.deepEqual(store.openTickets().map((t) => t.title), ['c', 'b', 'a']);
  store.setRank(a.id, 1, 'x');
  assert.deepEqual(store.openTickets().map((t) => [t.title, t.rank]), [['a', 1], ['c', 2], ['b', null]], 'c moved to 2');
  store.setRank(a.id, null, 'x');
  assert.deepEqual(store.openTickets().map((t) => [t.title, t.rank]), [['c', 1], ['b', null], ['a', null]], 'back to automatic, ranks compacted');
  assert.match(buildPriorityReport(store, '10:00'), /1\. .*#3[\s\S]*2\. .*#2/);
  store.updateTicket(c.id, { status: 'closed' }, 'x');
  store.updateTicket(a.id, { status: 'closed' }, 'x');
  store.updateTicket(b.id, { status: 'closed' }, 'x');
  assert.equal(buildPriorityReport(store), null, 'nothing open – no message');
});

test('priority report slots: Sun–Thu 08,10,12,14,16; late up to 1h; once per slot', () => {
  const p = (weekday, h, m = 0) => ({ day: 'd', weekday, minutes: h * 60 + m });
  const due = (parts, lastSlot = '') => prioritySlotDue({ parts, startMin: 480, endMin: 1020, everyHours: 2, lastSlot });
  assert.equal(due(p(0, 7, 59)), null);
  assert.equal(due(p(0, 8, 0)), 'd 08:00');
  assert.equal(due(p(0, 8, 40)), 'd 08:00', 'phone was asleep at 08:00');
  assert.equal(due(p(0, 9, 10)), null, 'more than an hour late – wait for 10:00');
  assert.equal(due(p(0, 10, 0)), 'd 10:00');
  assert.equal(due(p(0, 10, 5), 'd 10:00'), null, 'already sent');
  assert.equal(due(p(2, 16, 0)), 'd 16:00');
  assert.equal(due(p(2, 17, 0)), null, 'after 17:00');
  assert.equal(due(p(5, 10, 0)), null, 'Friday');
  assert.equal(due(p(6, 10, 0)), null, 'Saturday');
});
