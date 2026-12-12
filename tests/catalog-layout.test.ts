import { test } from 'node:test';
import assert from 'node:assert/strict';
import { catalogLayout } from '../apps/web/src/lib/catalog-layout.js';

test('catalog page sizes fill every column at narrow, desktop and ultrawide widths', () => {
  for (const width of [180, 220, 459, 700, 824, 1200, 1600, 2400, 4000]) {
    const { columns, pageSize } = catalogLayout(width);
    assert.equal(pageSize % columns, 0);
    assert.ok(pageSize >= columns);
    assert.ok(pageSize <= 100);
    assert.ok(columns === 1 || columns * 220 + (columns - 1) * 18 <= width);
  }
  assert.deepEqual(catalogLayout(824), { columns: 3, pageSize: 36 });
  assert.deepEqual(catalogLayout(1200), { columns: 5, pageSize: 35 });
  assert.deepEqual(catalogLayout(560, true), { columns: 2, pageSize: 36 });
  assert.deepEqual(catalogLayout(284, true), { columns: 2, pageSize: 36 });
  assert.deepEqual(catalogLayout(250, true), { columns: 1, pageSize: 36 });
});
