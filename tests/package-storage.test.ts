import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { LegacyHls } from '../packages/streaming/src/legacy-hls.js';
import { idleState } from '../packages/streaming/src/engine.js';

test('packaged media output can use a separate data directory while remaining scoped and loopback only', async () => {
  const application = resolve('.cache/package-test/application');
  const storage = resolve('.cache/package-test/state/runtime');
  const output = resolve(storage, 'tv-hls');
  const legacy = new LegacyHls(application, output, 'http://127.0.0.1:3000', idleState, storage);
  await legacy.close();
  assert.throws(() => new LegacyHls(application, output, 'http://127.0.0.1:3000', idleState));
  assert.throws(
    () =>
      new LegacyHls(
        application,
        resolve(storage, '../outside'),
        'http://127.0.0.1:3000',
        idleState,
        storage,
      ),
  );
  assert.throws(
    () => new LegacyHls(application, output, 'http://192.168.1.1:3000', idleState, storage),
  );
});
