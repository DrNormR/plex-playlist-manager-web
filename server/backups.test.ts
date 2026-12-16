import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchItems, today } from './backups.ts';

test('matchItems: keeps existing items in the copy order, removes extras, adds missing', () => {
  // Playlist now: a(1) x(2) b(3) a(4); copy wants: b a c a a
  const r = matchItems([['a', '1'], ['x', '2'], ['b', '3'], ['a', '4']], ['b', 'a', 'c', 'a', 'a']);
  assert.deepEqual(r.order, ['3', '1', '4']);
  assert.deepEqual(r.remove, ['2']);
  assert.deepEqual(r.toAdd, ['c', 'a']);
});

test('today: local YYYY-MM-DD', () => {
  assert.equal(today(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
});
