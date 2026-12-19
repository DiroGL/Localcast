import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cueLine, placeCues } from '../apps/web/src/lib/subtitles.js';

type Cue = { text: string; line: number | 'auto' };
const track = (...cues: Cue[]) => ({ cues }) as unknown as TextTrack;

test('a subtitle ends at the same height whether it has one line or three', () => {
  assert.equal(cueLine('Hola'), -3);
  assert.equal(cueLine('¿Quién anda ahí?\nSoy yo.'), -4);
  assert.equal(cueLine('Uno\nDos\nTres\n'), -5);
});

test('cues without a place get one, and a sign the file put elsewhere stays there', () => {
  const plain: Cue = { text: 'Hola', line: 'auto' };
  const fromBottom: Cue = { text: 'Uno\nDos', line: -1 };
  const sign: Cue = { text: 'Cartel', line: 10 };
  placeCues([track(plain, fromBottom, sign), { cues: null } as unknown as TextTrack]);
  assert.deepEqual([plain.line, fromBottom.line, sign.line], [-3, -4, 10]);
});

test('the television page places subtitles by the same rule', () => {
  const viewer = readFileSync('apps/web/public/viewer/viewer.js', 'utf8');
  const start = viewer.indexOf('function placeCues');
  const end = viewer.indexOf('function applyTracks');
  assert.ok(start > 0 && end > start, 'the rule is no longer where the test reads it');
  const cues: Cue[] = [
    { text: 'Hola', line: 'auto' },
    { text: 'Uno\nDos', line: -1 },
    { text: 'Cartel', line: 10 },
  ];
  const video = { textTracks: [{ cues }, { cues: null }] };
  new Function('video', `${viewer.slice(start, end)}; placeCues();`)(video);
  assert.deepEqual(
    cues.map((cue) => cue.line),
    [-3, -4, 10],
  );
});
