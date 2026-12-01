import { test } from 'node:test';
import assert from 'node:assert/strict';
import { watchdogStep } from '../src/watchdog.js';

const MIN = 60_000;
const opts = (now, extra = {}) => ({ now, connected: false, loggedOut: false, uptimeMs: 60 * MIN, alertAfterMs: 15 * MIN, restartAfterMs: 30 * MIN, ...extra });

test('down 15 min -> one SMS; 30 min -> restart; back online -> recovered SMS', () => {
  let s = { downSince: null, alerted: false, loggedOutAlerted: false };
  let r = watchdogStep(s, opts(0)); s = r.state;
  assert.deepEqual(r.actions, []);
  r = watchdogStep(s, opts(14 * MIN)); s = r.state;
  assert.deepEqual(r.actions, []);
  r = watchdogStep(s, opts(15 * MIN)); s = r.state;
  assert.deepEqual(r.actions, ['sms-down']);
  r = watchdogStep(s, opts(20 * MIN)); s = r.state;
  assert.deepEqual(r.actions, [], 'only one SMS');
  r = watchdogStep(s, opts(30 * MIN)); s = r.state;
  assert.deepEqual(r.actions, ['restart']);
  r = watchdogStep(s, opts(31 * MIN, { connected: true }));
  assert.deepEqual(r.actions, ['sms-recovered']);
  assert.equal(r.state.downSince, null);
});

test('logged out -> SMS right away, no restart loop; short blips -> nothing', () => {
  let r = watchdogStep({ downSince: null, alerted: false, loggedOutAlerted: false }, opts(0, { loggedOut: true }));
  assert.deepEqual(r.actions, ['sms-logged-out']);
  r = watchdogStep(r.state, opts(60 * MIN, { loggedOut: true }));
  assert.deepEqual(r.actions, []);
  const blip = watchdogStep({ downSince: 0, alerted: false }, opts(2 * MIN, { connected: true }));
  assert.deepEqual(blip.actions, []);
});

test('no restart right after a start (gives the new code time to connect)', () => {
  const r = watchdogStep({ downSince: 0, alerted: true }, opts(40 * MIN, { uptimeMs: 5 * MIN }));
  assert.deepEqual(r.actions, []);
});
