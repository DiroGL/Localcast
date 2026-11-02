import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canSaveProgress,
  parseProgress,
  readProgress,
  saveProgress,
  setProgressPosition,
  toggleWatched,
  PROGRESS_PREFIX,
} from '../apps/web/src/lib/playback-progress.js';
import type { Channel } from '../packages/shared/src/index.js';

test('browser bookmarks keep local and broadcast seconds and watched flags independently in one compact value', () => {
  const values = new Map<string, string>();
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
        removeItem: (key: string) => values.delete(key),
      },
    },
  });
  const movie: Channel = {
    id: 'movie',
    name: 'Movie',
    favorite: false,
    group: '',
    kind: 'vod',
    category: 'movies',
  };
  const episode: Channel = { ...movie, id: 'episode', category: 'series' };
  try {
    saveProgress(movie, 'local', 142.9, 1000);
    assert.equal(values.get(PROGRESS_PREFIX + movie.id), '142');
    saveProgress(movie, 'stream', 63.2, 1000);
    assert.equal(values.get(PROGRESS_PREFIX + movie.id), '142,63');
    saveProgress(episode, 'local', 949.9, 1000);
    assert.deepEqual(readProgress(episode.id).local, { seconds: 949, watched: false });
    saveProgress(episode, 'local', 950, 1000);
    assert.equal(values.get(PROGRESS_PREFIX + episode.id), '950v');
    assert.deepEqual(readProgress(movie.id).local, { seconds: 142, watched: false });
    saveProgress(episode, 'stream', 200, 1000);
    saveProgress(episode, 'local', 999.5, 1000);
    assert.deepEqual(readProgress(episode.id), {
      local: { seconds: 0, watched: true },
      stream: { seconds: 200, watched: false },
    });
    setProgressPosition(episode.id, 'local', 0);
    saveProgress(episode, 'local', 25, 1000);
    assert.deepEqual(readProgress(episode.id).local, { seconds: 25, watched: true });
    toggleWatched(episode.id, 'local');
    assert.deepEqual(readProgress(episode.id).local, { seconds: 25, watched: false });
    assert.deepEqual(readProgress(episode.id).stream, { seconds: 200, watched: false });
    saveProgress(movie, 'local', NaN, 1000);
    saveProgress(movie, 'local', -2, 1000);
    assert.equal(readProgress(movie.id).local.seconds, 142);
    saveProgress({ ...movie, kind: 'live' }, 'local', 100, 1000);
    assert.equal(readProgress(movie.id).local.seconds, 142);
    setProgressPosition(movie.id, 'local', 0);
    assert.equal(values.get(PROGRESS_PREFIX + movie.id), ',63');
    setProgressPosition(movie.id, 'stream', 0);
    assert.equal(values.has(PROGRESS_PREFIX + movie.id), false);
    saveProgress(movie, 'local', 50, null);
    assert.deepEqual(readProgress(movie.id).local, { seconds: 50, watched: false });
    assert.equal(canSaveProgress({ ...movie, category: 'tv' }), false);
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('missing or corrupt browser bookmarks start at zero', () => {
  for (const value of [null, '', '{}', '-1', '1.3', 'Infinity', 'NaN', '9'.repeat(30), '3vv']) {
    assert.deepEqual(parseProgress(value), {
      local: { seconds: 0, watched: false },
      stream: { seconds: 0, watched: false },
    });
  }
  assert.deepEqual(parseProgress('0v'), {
    local: { seconds: 0, watched: true },
    stream: { seconds: 0, watched: false },
  });
  assert.deepEqual(parseProgress('123v,45'), {
    local: { seconds: 123, watched: true },
    stream: { seconds: 45, watched: false },
  });
  assert.deepEqual(parseProgress(',45v'), {
    local: { seconds: 0, watched: false },
    stream: { seconds: 45, watched: true },
  });
  assert.deepEqual(parseProgress('123,broken'), {
    local: { seconds: 123, watched: false },
    stream: { seconds: 0, watched: false },
  });
  assert.deepEqual(parseProgress('1,2,3'), {
    local: { seconds: 0, watched: false },
    stream: { seconds: 0, watched: false },
  });
});
