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

// ---- problem files
import { classify } from './problems.ts';

test('classify: 10-bit or 4K HEVC is a problem unless an easy original exists; optimized copies count', () => {
  const v = (c: string, p: string, r: string, proxy?: number) => ({ videoCodec: c, videoProfile: p, videoResolution: r, proxyType: proxy });
  assert.deepEqual(classify({ Media: [v('hevc', 'main 10', '1080')] }), { problem: true, tenBit: true, res: '1080', optimized: false });
  assert.equal(classify({ Media: [v('hevc', 'main', '4k')] }).problem, true);
  assert.equal(classify({ Media: [v('hevc', 'main', '1080')] }).problem, false);
  assert.equal(classify({ Media: [v('hevc', 'main 10', '1080'), v('h264', 'high', '1080')] }).problem, false);
  const nemo = classify({ Media: [v('hevc', 'main', '4k'), v('h264', 'main', '720', 42)] });
  assert.deepEqual([nemo.problem, nemo.optimized], [true, true]);
});
