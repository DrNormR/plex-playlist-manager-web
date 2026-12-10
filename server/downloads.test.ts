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
