import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLocalFormatError } from '../apps/web/src/lib/local-compatibility.js';

test('automatic compatibility recognizes fatal format failures, including incompatible manifests', () => {
  for (const details of [
    'manifestIncompatibleCodecsError',
    'bufferAddCodecError',
    'bufferIncompatibleCodecsError',
    'bufferAppendError',
    'bufferAppendingError',
    'fragParsingError',
  ]) {
    assert.equal(isLocalFormatError({ fatal: true, details }), true, details);
    assert.equal(isLocalFormatError({ fatal: false, details }), false, details);
  }
});

test('automatic compatibility never treats missing data, a stall or DRM rejection as a format failure', () => {
  for (const details of [
    'manifestLoadError',
    'manifestLoadTimeOut',
    'fragLoadError',
    'fragLoadTimeOut',
    'levelLoadError',
    'bufferStalledError',
    'bufferNudgeOnStall',
    'bufferFullError',
    'keySystemNoKeys',
    'unknown',
  ])
    assert.equal(isLocalFormatError({ fatal: true, details }), false, details);
});
