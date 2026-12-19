import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { StreamEngine } from '../packages/streaming/src/engine.js';
import { serverPlan } from '../packages/shared/src/playback-buffer.js';

// Some sources omit their length, so FFmpeg keeps waiting after the last frame.
test('a title whose source never closes ends normally instead of reporting a stall', async () => {
  const folder = await mkdtemp(resolve(tmpdir(), 'localcast-end-'));
  const check = async (position: number, encodedUntil: number, seekable = true) => {
    const engine = new StreamEngine(resolve('.'), folder);
    const ended: (string | null)[] = [];
    engine.on('ended', ({ error }: { error: string | null }) => ended.push(error));
    engine.state = {
      ...engine.state,
      phase: 'live',
      generation: 'test',
      playback: {
        compatible: false,
        duration: 7297,
        offset: 0,
        position,
        seekable,
        audioTracks: [],
        subtitleTracks: [],
        audio: null,
        subtitle: null,
        paused: false,
        encodedUntil,
      },
    };
    const internal = engine as unknown as {
      progressAt: number;
      checkOutput(path: string): Promise<void>;
    };
    // One second more silence than the engine allows before it gives the source up.
    internal.progressAt = performance.now() - (serverPlan(undefined).stallSeconds + 1) * 1000;
    await internal.checkOutput(folder);
    return ended;
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.deepEqual(await check(7296.9, 7297), [null], 'local player at the last frame');
    assert.deepEqual(await check(7295, 7297), [null], 'broadcast clock stays 2 s behind');
    const stalled = ['La fuente dejó de enviar datos. Emisión detenida.'];
    assert.deepEqual(await check(3000, 3001), stalled, 'starved halfway through');
    assert.deepEqual(await check(7000, 7002), stalled, 'minutes before the end');
    assert.deepEqual(await check(7296.9, 7297, false), stalled, 'live sources never finish');
  } finally {
    console.warn = warn;
    await rm(folder, { recursive: true, force: true });
  }
});

import { holdAhead } from '../packages/streaming/src/progress.js';

test('an encoder that outruns the broadcast is held a few seconds ahead of it', () => {
  assert.equal(holdAhead(7.9, false), false);
  assert.equal(holdAhead(8, false), true);
  assert.equal(holdAhead(7.5, true), true, 'stays held until a second of margin is used');
  assert.equal(holdAhead(7, true), false);
});

test('a longer reserve moves the point where the encoder is held', () => {
  assert.equal(holdAhead(30, false, 60), false);
  assert.equal(holdAhead(60, false, 60), true);
  assert.equal(holdAhead(59.5, true, 60), true);
  assert.equal(holdAhead(59, true, 60), false);
});
