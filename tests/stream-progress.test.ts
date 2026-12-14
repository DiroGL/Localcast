import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EncodingPace,
  encoderBehind,
  playbackStalled,
} from '../packages/streaming/src/progress.js';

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

test('the panel is warned only when the encoder stays under real time while it may run', () => {
  const pace = new EncodingPace(45);
  pace.sample(0, 100);
  pace.sample(30_000, 130);
  assert.equal(pace.rate(), null, 'too short to judge a source that arrives in batches');
  pace.sample(60_000, 148);
  assert.equal(pace.rate(), 0.8);
  assert.equal(encoderBehind(pace.rate(), false), true);
  // A 6 s batch late is not falling behind once it averages out.
  pace.reset();
  pace.sample(0, 0);
  pace.sample(60_000, 54);
  assert.equal(encoderBehind(pace.rate(), false), false);
  // Once warned, it takes a clear recovery to stop.
  assert.equal(encoderBehind(0.94, true), true);
  assert.equal(encoderBehind(0.99, true), false);
  assert.equal(encoderBehind(null, true), true);
  assert.equal(encoderBehind(null, false), false);
});
