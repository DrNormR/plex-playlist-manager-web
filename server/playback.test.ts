import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chaptersOf, fpsOf, pickVersion, toVtt } from './playback.js';
import { keysOfUri } from './optimize.js';

test('toVtt converts SRT', () => {
  const srt = '﻿1\r\n00:00:01,500 --> 00:00:03,000\r\nHello\r\n\r\n2\r\n00:01:02,000 --> 00:01:04,250\r\nTwo\r\nlines\r\n';
  assert.equal(toVtt(srt, 'srt'), 'WEBVTT\n\n00:00:01.500 --> 00:00:03.000\nHello\n\n00:01:02.000 --> 00:01:04.250\nTwo\nlines\n');
});

test('toVtt converts ASS dialogue', () => {
  const ass = '[Script Info]\nTitle: x\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,{\\i1}Hello{\\i0}, there\\NNext line\n';
  assert.equal(toVtt(ass, 'ass'), 'WEBVTT\n\n00:00:01.500 --> 00:00:03.000\nHello, there\nNext line\n');
});

test('toVtt passes WebVTT through', () => {
  assert.equal(toVtt('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi\n', 'vtt'), 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi\n');
});

test('fpsOf prefers the stream frame rate, then the label', () => {
  assert.equal(fpsOf({ Part: [{ Stream: [{ streamType: 1, frameRate: 23.976 }] }], videoFrameRate: '24p' }), 23.976);
  assert.equal(fpsOf({ Part: [{ Stream: [{ streamType: 2 }] }], videoFrameRate: 'PAL' }), 25);
  assert.equal(fpsOf({ videoFrameRate: 'weird' }), undefined);
});

test('chaptersOf names and sorts chapters', () => {
  const c = chaptersOf({ Chapter: [{ index: 2, startTimeOffset: 5000, endTimeOffset: 9000 }, { index: 1, tag: 'Opening', startTimeOffset: 0, endTimeOffset: 5000, thumb: '/x' }] });
  assert.deepEqual(c.map((x) => [x.title, x.start]), [['Opening', 0], ['Chapter 2', 5000]]);
  assert.deepEqual(chaptersOf({}), []);
});

test('pickVersion: prefers a copy the browser plays as-is when the first one needs converting', () => {
  const hevc = { id: 1, container: 'mkv', videoCodec: 'hevc', audioCodec: 'aac' };
  const opt = { id: 2, container: 'mp4', videoCodec: 'h264', audioCodec: 'aac', proxyType: 42 };
  const h264mp4 = { id: 3, container: 'mp4', videoCodec: 'h264', audioCodec: 'aac' };
  assert.equal(pickVersion([hevc, opt], ''), 1);
  assert.equal(pickVersion([hevc, opt], '1'), 0); // chosen in Play Version: keep it
  assert.equal(pickVersion([h264mp4, opt], ''), 0);
  assert.equal(pickVersion([hevc], ''), 0);
  assert.equal(pickVersion([], ''), 0);
});

test('keysOfUri: titles a Background Processing entry covers', () => {
  assert.deepEqual(keysOfUri('library://f5dd/item/%2Flibrary%2Fmetadata%2F353561'), ['353561']);
  assert.deepEqual(keysOfUri('library://x/item/%2Flibrary%2Fmetadata%2F1%2C2%2C3'), ['1', '2', '3']);
  assert.deepEqual(keysOfUri('library://x/directory/%2Flibrary%2Fsections%2F4%2Fall'), []);
});
