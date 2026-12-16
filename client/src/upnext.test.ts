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

// ---- TV shows
import { showRun, showStart } from './components/UpNext.tsx';
import { continuePoint } from './components/EpisodeList.tsx';

const ep = (s: number, e: number, extra: Partial<Item> = {}): Item =>
  it(`${s}-${e}`, { type: 'episode', parentIndex: s, index: e, title: `Ep ${e}`, grandparentTitle: 'Show', grandparentKey: 'show', ...extra });

test('showRun: regular episodes stay with regular ones, specials with specials', () => {
  const all = [ep(0, 1), ep(1, 1), ep(1, 2), ep(2, 1)];
  assert.deepEqual(showRun(all, ep(1, 2)).map((x) => x.ratingKey), ['1-1', '1-2', '2-1']);
  assert.deepEqual(showRun(all, ep(0, 1)).map((x) => x.ratingKey), ['0-1']);
});

test('next episode crosses into the next season, and stops after the finale', () => {
  const run = [ep(1, 1), ep(1, 2), ep(2, 1)];
  assert.deepEqual(pickNext(run, ep(1, 2), 'after', true).target, { index: 2, offset: 0 });
  assert.equal(pickNext(run, ep(2, 1), 'after', true).target, null);
});

test('showStart: after the episode watched last, even if an earlier one was skipped', () => {
  const run = [ep(1, 1), ep(1, 2, { viewCount: 1, lastViewedAt: 5 }), ep(1, 3)];
  assert.deepEqual(showStart(run), { index: 2, offset: 0, why: 'next-after-last' });
  // Nothing watched: the first episode.
  assert.equal(showStart([ep(1, 1), ep(1, 2)])!.index, 0);
});

test('continuePoint: labels and specials', () => {
  assert.equal(continuePoint([ep(1, 1), ep(1, 2)])!.label, 'Play S01E01');
  assert.equal(continuePoint([ep(1, 1, { viewCount: 1, lastViewedAt: 3 }), ep(1, 2)])!.label, 'Continue S01E02');
  const inProgress = continuePoint([ep(1, 1, { viewOffset: 600_000, lastViewedAt: 3 }), ep(1, 2)])!;
  assert.equal(inProgress.label, 'Resume S01E01');
  assert.equal(inProgress.offset, 600_000);
  assert.equal(continuePoint([ep(1, 1, { viewCount: 1, lastViewedAt: 3 }), ep(1, 2, { viewCount: 1, lastViewedAt: 4 })])!.label, 'Play from S01E01');
  // Specials aren't part of "continue" when there are regular episodes.
  assert.deepEqual(continuePoint([ep(0, 1), ep(1, 1)])!.run.map((x) => x.ratingKey), ['1-1']);
  assert.equal(continuePoint([]), null);
});

// ---- download time left
import { fmtLeft, timeLeft } from './util.ts';

test('timeLeft: pace so far, only once there is enough to go on', () => {
  assert.equal(timeLeft(0, 0.5, 60_000), null); // not started
  assert.equal(timeLeft(1_000, 0.5, 5_000), null); // too early
  assert.equal(timeLeft(0, 0.01, 60_000), null); // too little done
  assert.equal(timeLeft(1, 0.25, 60_001), 180_000); // a quarter in a minute: three more
  assert.equal(fmtLeft(180_000), 'about 3 min left');
  assert.equal(fmtLeft(20_000), 'less than a minute left');
  assert.equal(fmtLeft(65 * 60_000), 'about 1 h 5 min left');
  assert.equal(fmtLeft(null), '');
});

// ---- ticking several titles
import { pickRange } from './components/rangePick.ts';
import { coverage } from './components/MultiPlaylistChecks.tsx';

test('pickRange: Shift ticks the whole range like the anchor, skipping collections', () => {
  const list = ['a', 'b', 'c', 'd', 'e'].map((k) => it(k));
  list[2] = it('c', { type: 'collection' });
  let r = pickRange(list, new Map(), null, list[1], false); // tick b
  r = pickRange(list, r.picked, r.anchor, list[4], true); // Shift-click e
  assert.deepEqual([...r.picked.keys()].sort(), ['b', 'd', 'e']);
  // Upwards works too, and unticking the anchor then Shift-clicking unticks a range.
  r = pickRange(list, r.picked, null, list[4], false); // untick e (new anchor, off)
  r = pickRange(list, r.picked, r.anchor, list[3], true);
  assert.deepEqual([...r.picked.keys()], ['b']);
  // Shift without an anchor is a plain tick.
  assert.deepEqual([...pickRange(list, new Map(), null, list[0], true).picked.keys()], ['a']);
});

test('coverage: all, some or none of the ticked titles in a playlist', () => {
  const p = { entries: [{ pid: '1', rk: 'a' }, { pid: '2', rk: 'x', gk: 'show' }] } as any;
  assert.equal(coverage(p, [it('a')]).state, 'all');
  assert.equal(coverage(p, [it('a'), it('b')]).state, 'some');
  assert.equal(coverage(p, [it('b')]).state, 'none');
  assert.equal(coverage(p, [it('show', { type: 'show' })]).state, 'all'); // a show counts by its episodes
});

// ---- playlist backups
import { diffCopy, diffLabel } from './components/backupDiff.ts';

test('diffCopy: gone, added, reordered and duplicates', () => {
  assert.deepEqual(diffCopy(['a', 'b', 'c'], ['a', 'b', 'c']), { back: [], extra: [], reordered: false, same: true });
  const d = diffCopy(['a', 'b', 'c'], ['a', 'x', 'c', 'y']);
  assert.deepEqual([d.back, d.extra], [[1], [1, 3]]);
  assert.equal(diffLabel(d), '1 gone since · 2 added since');
  assert.equal(diffLabel(diffCopy(['a', 'b'], ['b', 'a'])), 'different order');
  // A title twice in the copy but once now: one copy is "gone".
  assert.deepEqual(diffCopy(['a', 'a', 'b'], ['a', 'b']).back, [1]);
});
