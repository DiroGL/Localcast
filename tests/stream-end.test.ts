import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { StreamEngine } from '../packages/streaming/src/engine.js';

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
    internal.progressAt = performance.now() - 26000;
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
