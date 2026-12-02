import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickNext } from './components/UpNext.tsx';
import type { Item } from './types.ts';

const it = (rk: string, extra: Partial<Item> = {}): Item => ({ ratingKey: rk, title: rk, displayTitle: rk, type: 'movie', duration: 3_600_000, ...extra });

test('pickNext: the item after this one', () => {
  const items = [it('a', { viewCount: 1 }), it('b'), it('c', { viewOffset: 600_000 }), it('d')];
  assert.deepEqual(pickNext(items, it('b'), 'after', true).target, { index: 2, offset: 600_000 });
  // Last item: nothing after it.
  assert.equal(pickNext(items, it('d'), 'after', true).target, null);
});

test('pickNext: resume the playlist counts the title just finished as watched', () => {
  const items = [it('a', { viewCount: 1 }), it('b'), it('c'), it('d')];
  // b was the first unwatched item; finishing it makes c the resume point.
  assert.deepEqual(pickNext(items, it('b'), 'resume', true).target, { index: 2, offset: 0 });
  // Stopped early (not finished): b is still the resume point.
  assert.deepEqual(pickNext(items, it('b'), 'resume', false).target, { index: 1, offset: 0 });
});
