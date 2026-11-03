import test from 'node:test';
import assert from 'node:assert/strict';
import { programmeMatcher } from '../apps/server/src/assistant/programme-search.js';

test('MotoGP race excludes post-race and Moto2 despite shared descriptions', () => {
  const matches = programmeMatcher('la carrera de moto gp en catch up');
  const description = 'MotoGP. El GP de Malasia: carrera del mundial.';
  assert.equal(
    matches('Petronas Grand Prix of Malaysia - Grand Prix MotoGP', description, 'DAZN MotoGP'),
    true,
  );
  assert.equal(
    matches('Petronas Grand Prix of Malaysia - Post Carreras', description, 'DAZN MotoGP'),
    false,
  );
  assert.equal(
    matches('Petronas Grand Prix of Malaysia - Carrera Moto2', description, 'DAZN MotoGP'),
    false,
  );
  assert.equal(
    matches('Petronas Grand Prix of Malaysia - Sprint MotoGP', description, 'DAZN MotoGP'),
    false,
  );
});

test('sprint and Moto2 requests retain their own session and class', () => {
  assert.equal(programmeMatcher('sprint motogp')('Sprint MotoGP', '', 'DAZN MotoGP'), true);
  assert.equal(
    programmeMatcher('sprint motogp')('Grand Prix MotoGP', 'Sprint MotoGP', 'DAZN MotoGP'),
    false,
  );
  assert.equal(programmeMatcher('carrera moto2')('Carrera Moto2', '', 'DAZN MotoGP'), true);
});
