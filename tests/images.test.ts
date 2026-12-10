import test from 'node:test';
import assert from 'node:assert/strict';
import { keepPicture, thumbnailUrl } from '../apps/web/src/lib/images.js';

const tmdb = (size: string) => `https://image.tmdb.org/t/p/${size}/abc.jpg`;

test('TMDB artwork is requested just large enough for the card on this screen', () => {
  // Series art from a list may be a 16:9 still cropped to a tall card: it needs more width.
  assert.equal(thumbnailUrl(tmdb('w300'), 'series'), tmdb('w780'));
  assert.equal(thumbnailUrl(tmdb('w600_and_h900_bestv2'), 'series'), tmdb('w780'));
  // A poster fills the width of its card: 342 px up to a 125 % screen, 500 px beyond.
  assert.equal(thumbnailUrl(tmdb('original'), 'movies', 1), tmdb('w342'));
  assert.equal(thumbnailUrl(tmdb('original'), 'movies', 1.25), tmdb('w342'));
  assert.equal(thumbnailUrl('http://image.tmdb.org/t/p/w400/abc.jpg', 'movies', 1.5), tmdb('w500'));
});

test('a card keeps the first picture it showed', () => {
  assert.equal(keepPicture('1:a', null, undefined), undefined);
  assert.equal(keepPicture('1:a', null, 'https://a/logo.jpg'), 'https://a/logo.jpg');
  // A better one that turns up later does not replace it while the panel is open.
  assert.equal(keepPicture('1:a', 'https://a/cover.jpg'), 'https://a/logo.jpg');
  // Another catalogue starts over.
  assert.equal(keepPicture('2:a', 'https://a/cover.jpg'), 'https://a/cover.jpg');
});

test('other artwork addresses are left as they are', () => {
  for (const url of [
    'http://images.example.test/t/p/w300/logo.png',
    'https://image.tmdb.org/t/p/w300/logo.svg',
    'not a url',
  ])
    assert.equal(thumbnailUrl(url, 'series'), url);
});
