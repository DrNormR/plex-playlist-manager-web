import { test } from 'node:test';
import assert from 'node:assert/strict';
import { afterLastWatched, firstUnfinished, isFinished } from './resume.ts';

const H = 3_600_000;

test('isFinished', () => {
  assert.equal(isFinished({ viewCount: 1 }), true);
  assert.equal(isFinished({}), false);
  assert.equal(isFinished({ viewOffset: H - 30_000, duration: H }), true); // in the credits
  assert.equal(isFinished({ viewOffset: H / 2, duration: H, viewCount: 1 }), false); // rewatch in progress
  assert.equal(isFinished({ viewOffset: 3000, duration: 8000 }), false); // short clip
  assert.equal(isFinished({ viewOffset: 7500, duration: 8000 }), true);
});

test('firstUnfinished', () => {
  const items = [{ viewCount: 1 }, { viewCount: 1 }, { viewOffset: 600_000, duration: H }, {}];
  assert.deepEqual(firstUnfinished(items), { index: 2, offset: 600_000, why: 'in-progress' });
  assert.deepEqual(firstUnfinished([{ viewCount: 1 }, {}, {}]), { index: 1, offset: 0, why: 'unwatched' });
  assert.equal(firstUnfinished([{ viewCount: 1 }, { viewCount: 1 }]), null);
  // A watched item that is being rewatched counts as in progress.
  assert.deepEqual(firstUnfinished([{ viewCount: 2, viewOffset: 100_000, duration: H }]), { index: 0, offset: 100_000, why: 'in-progress' });
});

test('afterLastWatched', () => {
  // Watched out of order: #3 most recently, finished → start #4.
  const items = [
    { viewCount: 1, lastViewedAt: 100 },
    {},
    { viewCount: 1, lastViewedAt: 300 },
    {},
  ];
  assert.deepEqual(afterLastWatched(items), { index: 3, offset: 0, why: 'next-after-last' });
  // Most recent is in progress → resume it.
  const prog = [{ viewCount: 1, lastViewedAt: 100 }, { viewOffset: 5000, duration: H, lastViewedAt: 200 }, {}];
  assert.deepEqual(afterLastWatched(prog), { index: 1, offset: 5000, why: 'last-in-progress' });
  // Last one watched is the final item → nothing to continue.
  assert.equal(afterLastWatched([{}, { viewCount: 1, lastViewedAt: 5 }]), null);
  assert.equal(afterLastWatched([{}, {}]), null);
});
