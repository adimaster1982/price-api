import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localParts, parseTime, reportDue, isWorkDay } from '../src/scheduler.js';

test('Israel time and weekday', () => {
  // 2026-11-29 06:00 UTC = 08:00 in Israel (winter, UTC+2), a Sunday.
  const p = localParts('Asia/Jerusalem', new Date('2026-11-29T06:00:00Z'));
  assert.deepEqual(p, { day: '2026-11-29', weekday: 0, minutes: 480 });
  assert.equal(parseTime('08:00'), 480);
  assert.equal(parseTime('off'), null);
});

test('morning report: Sun–Thu from 08:00, once a day, late if the phone slept, never Fri/Sat', () => {
  const at = (weekday, h, m = 0, day = 'd') => ({ day, weekday, minutes: h * 60 + m });
  const due = (parts, lastSentDay = '') => reportDue({ parts, reportMinutes: 480, lastSentDay });
  assert.equal(due(at(0, 7, 59)), false, 'before 08:00');
  assert.equal(due(at(0, 8, 0)), true, 'Sunday 08:00');
  assert.equal(due(at(0, 9, 37)), true, 'phone was asleep at 08:00 – still sent');
  assert.equal(due(at(0, 8, 30), 'd'), false, 'already sent today');
  assert.equal(due(at(4, 8, 0)), true, 'Thursday');
  assert.equal(due(at(5, 8, 0)), false, 'Friday');
  assert.equal(due(at(6, 8, 0)), false, 'Saturday');
  assert.equal(due(at(1, 13, 0)), false, 'too late in the day');
  assert.equal(reportDue({ parts: at(0, 8), reportMinutes: null, lastSentDay: '' }), false, 'off');
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(isWorkDay), [true, true, true, true, true, false, false]);
});
