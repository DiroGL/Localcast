import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { StreamEngine } from '../packages/streaming/src/engine.js';
import { SHARED_LEAD } from '../packages/shared/src/playback-buffer.js';

/**
 * Every device that follows a shared film is sent to the shared position. Measured before this
 * existed (1080p film, AMD AMF): in Corto, Automático and Sin búfer that position was only 1.3 to
 * 1.9 s behind the last piece published, sometimes past it, so a Fire TV ran out of video, fell
 * behind, was sent forward again and stalled again. It now stays SHARED_LEAD seconds behind.
 */
type Internals = {
  publishedUntil: number;
  encodingEnded: boolean;
  clockAt: number;
  advanceClock(): void;
};

async function film(
  {
    position,
    encodedUntil,
    publishedUntil,
    ended = false,
    duration = 600,
  }: {
    position: number;
    encodedUntil: number;
    publishedUntil: number;
    ended?: boolean;
    duration?: number;
  },
  elapsed = 0.5,
) {
  const folder = await mkdtemp(resolve(tmpdir(), 'localcast-clock-'));
  const engine = new StreamEngine(resolve('.'), folder);
  engine.state = {
    ...engine.state,
    phase: 'live',
    generation: 'clock',
    playback: {
      compatible: false,
      duration,
      offset: 0,
      position,
      seekable: true,
      audioTracks: [],
      subtitleTracks: [],
      audio: null,
      subtitle: null,
      paused: false,
      encodedUntil,
    },
  };
  const internal = engine as unknown as Internals;
  internal.publishedUntil = publishedUntil;
  internal.encodingEnded = ended;
  internal.clockAt = performance.now() - elapsed * 1000;
  internal.advanceClock();
  await rm(folder, { recursive: true, force: true });
  // The clock also counts the microseconds this call takes.
  return Math.round(engine.state.playback!.position * 100) / 100;
}

test('three pieces is the least lead a shared film keeps over its followers', () => {
  assert.equal(SHARED_LEAD, 6);
});

test('the shared position never comes closer than the lead to the last piece published', async () => {
  // The encoder says 32.5 s, but only pieces up to 30 s exist.
  assert.equal(await film({ position: 23.9, encodedUntil: 32.5, publishedUntil: 30 }), 24);
  assert.equal(await film({ position: 24, encodedUntil: 32.5, publishedUntil: 30 }), 24);
  // With enough prepared it runs at the speed of the clock.
  assert.equal(await film({ position: 10, encodedUntil: 32.5, publishedUntil: 30 }), 10.5);
  // Before anything is published it waits at the start.
  assert.equal(await film({ position: 0, encodedUntil: 3, publishedUntil: 0 }), 0);
});

test('the end of a film is reached once it is all prepared', async () => {
  assert.equal(
    await film({ position: 597, encodedUntil: 600, publishedUntil: 600, ended: true }, 2),
    599,
  );
  // A source that never closes leaves its last piece unpublished: the clock still gets close
  // enough to the end for the broadcast to finish instead of reporting a stall.
  assert.equal(await film({ position: 597, encodedUntil: 599.6, publishedUntil: 598 }, 1), 597.6);
});
