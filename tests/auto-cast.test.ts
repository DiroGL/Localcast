import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoCast } from '../apps/web/src/lib/auto-cast.js';
import type { StreamPhase } from '../packages/shared/src/index.js';

const sends = (phases: StreamPhase[]) => {
  let armed = false;
  return phases.filter((phase) => {
    const next = autoCast(armed, phase);
    armed = next.armed;
    return next.send;
  }).length;
};

test('a new broadcast is sent to the television once', () => {
  assert.equal(sends(['idle', 'probing', 'preparing', 'live', 'live']), 1);
  assert.equal(sends(['error', 'preparing', 'live']), 1);
});

test('opening the panel, reconnecting or changing channel does not send again', () => {
  assert.equal(sends(['live', 'live']), 0, 'the panel opened during a broadcast');
  assert.equal(sends(['idle', 'live', 'reconnecting', 'live', 'preparing', 'live']), 1);
});
