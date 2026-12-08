import test from 'node:test';
import assert from 'node:assert/strict';
import { thumbnailUrl } from '../apps/web/src/lib/images.js';

const tmdb = (size: string) => `https://image.tmdb.org/t/p/${size}/abc.jpg`;

test('TMDB artwork is requested large enough for the catalogue cards', () => {
  // Series art is a 16:9 still cropped to a tall card, so it needs more width than a poster.
  assert.equal(thumbnailUrl(tmdb('w300'), 'series'), tmdb('w780'));
  assert.equal(thumbnailUrl(tmdb('w600_and_h900_bestv2'), 'series'), tmdb('w780'));
  assert.equal(thumbnailUrl(tmdb('original'), 'movies'), tmdb('w500'));
  assert.equal(thumbnailUrl('http://image.tmdb.org/t/p/w400/abc.jpg', 'movies'), tmdb('w500'));
});

test('other artwork addresses are left as they are', () => {
  for (const url of [
    'http://images.example.test/t/p/w300/logo.png',
    'https://image.tmdb.org/t/p/w300/logo.svg',
    'not a url',
  ])
    assert.equal(thumbnailUrl(url, 'series'), url);
});
