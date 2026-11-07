import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playbackStalled } from '../packages/streaming/src/progress.js';

test('stall detection distinguishes playable buffer, actual starvation, pause, EOF and live sources', () => {
  const base = {
    now: 60000,
    progressAt: 0,
    held: false,
    encodingEnded: false,
    seekable: true,
    position: 10,
    encodedUntil: 58,
  };
  assert.equal(playbackStalled(base), false, 'prepared movie can still be played');
  assert.equal(
    playbackStalled({ ...base, position: 56 }),
    true,
    'emptying buffer and no source progress must fail',
  );
  assert.equal(
    playbackStalled({ ...base, position: 56, progressAt: 40000 }),
    false,
    'allow the source its recovery grace period',
  );
  assert.equal(playbackStalled({ ...base, held: true, position: 56 }), false);
  assert.equal(playbackStalled({ ...base, encodingEnded: true, position: 56 }), false);
  assert.equal(
    playbackStalled({ ...base, seekable: false }),
    true,
    'a dead live channel cannot rely on a VOD buffer',
  );
});
