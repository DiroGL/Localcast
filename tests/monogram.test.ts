import test from 'node:test';
import assert from 'node:assert/strict';
import { monogram } from '../apps/web/src/lib/monogram.js';

test('a channel without logo shows its initials', () => {
  assert.equal(monogram('KINO HITS (2019) HD')?.text, 'KH');
  assert.equal(monogram('Canal 2000')?.text, 'C2');
  assert.equal(monogram('&FLIX (D)')?.text, 'FL');
  assert.equal(monogram('(CAN) BabyTV Mandarin (S)')?.text, 'BM');
  assert.equal(monogram('ES | LA 1 FHD')?.text, 'L1');
  assert.equal(monogram('Étoile')?.text, 'ET');
});

test('the colour belongs to the channel, not to its quality or its list tags', () => {
  const hd = monogram('Antena 3 HD')!;
  assert.equal(hd.hue, monogram('ES: Antena 3 SD')!.hue);
  assert.equal(hd.hue, monogram('Antena 3 (D)')!.hue);
  assert.ok(hd.hue >= 0 && hd.hue < 360);
  assert.notEqual(monogram('Cuatro')!.hue, monogram('Telecinco')!.hue);
});

test('a name with nothing to initial gives none, so the icon stays', () => {
  assert.equal(monogram('(D) HD'), null);
  assert.equal(monogram('###'), null);
  assert.equal(monogram(''), null);
});
