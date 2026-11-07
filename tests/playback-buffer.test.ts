import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localVodBufferSeconds } from '../packages/shared/src/playback-buffer.js';

test('local VOD reserve covers short interruptions and shrinks for high bitrates', () => {
  assert.equal(localVodBufferSeconds(), 12);
  assert.equal(localVodBufferSeconds(NaN), 12);
  assert.equal(localVodBufferSeconds(5_000_000), 12);
  assert.equal(localVodBufferSeconds(80_000_000), 6);
  assert.equal(localVodBufferSeconds(300_000_000), 3);
});
