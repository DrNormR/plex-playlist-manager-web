import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chaptersOf, fpsOf, toVtt } from './playback.js';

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
