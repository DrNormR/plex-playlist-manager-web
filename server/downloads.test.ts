import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileNameOf } from './downloads.js';

test('fileNameOf: episodes and movies, without characters Windows forbids', () => {
  assert.equal(
    fileNameOf({ type: 'episode', title: 'The Long Bright Dark', grandparentTitle: 'True Detective', parentIndex: 1, index: 1, quality: '720' }),
    'True Detective - S01E01 - The Long Bright Dark (720p).mp4',
  );
  assert.equal(fileNameOf({ type: 'movie', title: 'Alien: Covenant', year: 2017, quality: '1080' }), 'Alien Covenant (2017) (1080p).mp4');
  assert.equal(fileNameOf({ type: 'movie', title: 'What?', quality: '480' }), 'What (480p).mp4');
});

import { checkParts, firstSegment, parseIndex } from './downloads.ts';

test('parseIndex: segments with their lengths', () => {
  const idx = '#EXTM3U\n#EXT-X-TARGETDURATION:3\n#EXTINF:2.919,\n00000.ts\n#EXTINF:3,\n00001.ts?x=1\n#EXT-X-ENDLIST\n';
  assert.deepEqual(parseIndex(idx), [{ uri: '00000.ts', dur: 2.919 }, { uri: '00001.ts?x=1', dur: 3 }]);
});

test('checkParts: keeps recorded parts, stops at a missing or short one', () => {
  const parts = [{ file: 'part-0.ts', seconds: 100, bytes: 1000 }, { file: 'part-1.ts', seconds: 50, bytes: 500 }, { file: 'part-2.ts', seconds: 0, bytes: 0 }];
  // part-1 has extra bytes from a piece cut off mid-write: kept (trimmed by the caller).
  assert.deepEqual(checkParts(parts, (f) => ({ 'part-0.ts': 1000, 'part-1.ts': 900, 'part-2.ts': 0 })[f] ?? null), { keep: parts.slice(0, 2), seconds: 150 });
  // part-0 shorter than recorded: nothing usable.
  assert.deepEqual(checkParts(parts, () => 10), { keep: [], seconds: 0 });
  assert.deepEqual(checkParts(parts, (f) => (f === 'part-0.ts' ? 1000 : null)), { keep: parts.slice(0, 1), seconds: 100 });
});

test('firstSegment: skips the stubs Plex lists before the point it carries on from', () => {
  // Plex's real index for a 1397 s episode: 174 pieces of 8 s and one of 5 s, from 0:00.
  const whole = [...Array(174).fill({ dur: 8 }), { dur: 5 }];
  assert.equal(firstSegment(whole, 0, 1397), 0);
  assert.equal(firstSegment(whole, 1168, 1397), 146);
  assert.equal(firstSegment(whole, 1168), 146); // length unknown: Plex's usual whole index
  // An index that lists only what is left starts at its first piece.
  assert.equal(firstSegment(whole.slice(146), 1168, 1397), 0);
  // Carrying on twice: the second run starts where both runs together reached.
  assert.equal(firstSegment(whole, 1168 + 200, 1397), 171);
});
