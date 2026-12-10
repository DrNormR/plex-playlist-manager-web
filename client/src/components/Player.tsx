import { useCallback, useEffect, useRef, useState } from 'react';
import type Hls from 'hls.js';
import { api, errMsg, thumbUrl } from '../api';
import { useApp, useCanManageLibrary } from '../ctx';
import type { Item, PlayInfo } from '../types';
import { Thumb } from './Thumb';
import { fmtClock, fmtDuration } from '../util';
import { isFinished } from '../resume';
import { UpNext, pickNext, showRun, type UpNextChoice } from './UpNext';
import { rememberPosition } from '../offline';

/** What the player needs for a downloaded copy: a plain MP4, nothing to ask Plex. */
const localInfo = (i: Item): PlayInfo => ({
  mode: 'direct', url: i.localUrl!, session: '', duration: i.duration, viewOffset: 0, title: i.title, container: 'mp4',
  partId: '', mediaId: '', versions: [], audio: [], subtitles: [], chapters: [],
});
import { VersionList, rememberVersion, rememberedVersion, versionLabel } from './VersionList';

export interface PlayRequest {
  queue: Item[];
  index: number;
  /** Milliseconds into queue[index]. */
  offset: number;
  /** Version (media id) to play for queue[index]; otherwise the one last chosen, or the first. */
  mediaId?: string;
  /** Shown in the header, e.g. the playlist name. */
  title?: string;
}

const REPORT_MS = 10_000;
/** How long a video may try to play without moving before the player offers a way out. */
const STALL_MS = 15_000;
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const pad = (n?: number) => String(n ?? 0).padStart(2, '0');
/** "1:02:14.12": the time plus the frame within that second. */
const timecode = (sec: number, fps: number) => {
  const whole = Math.floor(sec + 1e-6);
  const f = Math.floor((sec - whole) * fps + 1e-3);
  return `${fmtClock(whole * 1000)}.${String(f).padStart(2, '0')}`;
};
const label = (i: Item) => (i.type === 'episode' ? `${i.grandparentTitle} · S${pad(i.parentIndex)}E${pad(i.index)} · ${i.title}` : i.title);

export const SHORTCUTS: [string, string][] = [
  ['Space / K', 'Play / pause'],
  ['F, or double-click', 'Full screen'],
  ['M', 'Mute'],
  ['← / J', 'Back 10 seconds'],
  ['→ / L', 'Forward 30 seconds'],
  ['Shift + ← / →', 'Back / forward 1 second'],
  [', / .', 'Back / forward one frame (pauses)'],
  ['Home / End', 'Start / last 10 seconds'],
  ['[ / ]', 'Previous / next chapter'],
  ['Shift + C, or Ctrl/⌘ + C', 'Copy the current frame'],
  ['↑ / ↓', 'Volume'],
  ['0 – 9', 'Jump to 0% – 90%'],
  ['C', 'Subtitles on / off'],
  ['A', 'Next audio track'],
  ['Shift + < / >', 'Slower / faster'],
  ['Shift + N / P', 'Next / previous item'],
  ['Q', 'Show / hide the queue'],
  ['I', 'File info and versions'],
  ['?', 'This help'],
  ['Esc', 'Leave full screen, or close'],
];

/**
 * Full-window player. Plays queue[index] (resuming at `offset`), reports progress to Plex,
 * and moves on to the next item when one finishes.
 */
export function Player({ req, onClose, onProgress }: {
  req: PlayRequest;
  onClose: () => void;
  /** Called when an item's watch state changed, so lists can refresh. */
  onProgress?: () => void;
}) {
  const { acct, notify } = useApp();
  const acctId = acct!.id;
  const video = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const hls = useRef<Hls | null>(null);
  const [index, setIndex] = useState(req.index);
  const [startAt, setStartAt] = useState(req.offset);
  const [reload, setReload] = useState(0);
  const [info, setInfo] = useState<PlayInfo | null>(null);
  const [error, setError] = useState('');
  /** Where playback got stuck (seconds), if it has been trying to play without moving. */
  const [stalled, setStalled] = useState<number | null>(null);
  const stalledRef = useRef<number | null>(null);
  const lastProgress = useRef(Date.now());
  const lastPos = useRef(-1);
  const [autoNext, setAutoNext] = useState(() => localStorage.getItem('ppm.autonext') !== '0');
  const [forceTranscode, setForceTranscode] = useState(false);
  const [showQueue, setShowQueue] = useState(() => localStorage.getItem('ppm.player.queue') !== '0');
  const [speed, setSpeed] = useState(() => Number(localStorage.getItem('ppm.player.speed')) || 1);
  const [help, setHelp] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [mediaId, setMediaId] = useState<string | undefined>(() => req.mediaId ?? rememberedVersion(req.queue[req.index]?.ratingKey ?? ''));
  const [osd, setOsd] = useState('');
  const osdTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastSub = useRef<string>('');
  const lastReport = useRef(0);
  // Each load of an item gets a number, so late events from an earlier item can't act on this one.
  const loadId = useRef(0);
  const loadStart = useRef(0);
  /** Seconds actually played during this load (seeks don't count). */
  const played = useRef({ last: -1, total: 0 });
  /** When the user last jumped (seek bar, arrows, number keys): an "ended" right after that is real. */
  const userSeekAt = useRef(0);
  /** The load in which the user jumped close to the end (so an "ended" soon after is real). */
  const nearEndLoad = useRef(-1);
  const [hover, setHover] = useState<{ pct: number; t: number } | null>(null);
  const [hoverImg, setHoverImg] = useState('');
  const [scrubOn, setScrubOn] = useState(false);
  const scrubVid = useRef<HTMLVideoElement>(null);
  const scrubWant = useRef<number | null>(null);
  const scrubBusy = useRef(false);
  const seekLoad = useRef(-1);
  const retried = useRef(0);
  // Own controls (instead of the browser's): playback state mirrored for the overlay.
  const [paused, setPaused] = useState(true);
  const [time, setTime] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [vol, setVol] = useState(1);
  const [muted, setMuted] = useState(false);
  const [isFs, setIsFs] = useState(false);
  const [idle, setIdle] = useState(false);
  const idleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const overControls = useRef(false);
  const clickTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [queue, setQueue] = useState(req.queue);
  // A title played on its own can carry on into a playlist it's in.
  const [title, setTitle] = useState(req.title);
  const [upNext, setUpNext] = useState<UpNextChoice | null>(null);
  const single = queue.length === 1 && !title;
  const item = queue[index];

  const posMs = () => Math.round((video.current?.currentTime ?? 0) * 1000);
  const durMs = () => info?.duration ?? item?.duration ?? Math.round((video.current?.duration || 0) * 1000);

  const flash = (text: string) => {
    setOsd(text);
    clearTimeout(osdTimer.current);
    osdTimer.current = setTimeout(() => setOsd(''), 1200);
  };

  const report = useCallback(
    (state: 'playing' | 'paused' | 'stopped') => {
      if (!item) return;
      // Nothing useful to say in the first moments (and "0:00" could wipe a resume point
      // before the player has jumped to it).
      if (posMs() < 2000) return;
      lastReport.current = Date.now();
      if (item.localId) rememberPosition(item.localId, posMs());
      // Downloaded copies of Plex titles report too (when online), so Plex keeps the resume point.
      if (item.ratingKey) api.timeline(acctId, item.ratingKey, state, posMs(), durMs()).catch(() => {});
    },
    [acctId, item, info], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Load the current item (again after a track change).
  useEffect(() => {
    if (!item) return;
    let live = true;
    setError('');
    setStalled((stalledRef.current = null));
    lastProgress.current = Date.now();
    const el = video.current!;
    const myLoad = ++loadId.current;
    loadStart.current = Date.now();
    played.current = { last: -1, total: 0 };
    setTime(startAt / 1000);
    setBuffered(0);
    let onMeta: (() => void) | null = null;
    hls.current?.destroy();
    hls.current = null;
    el.removeAttribute('src');
    el.load();
    (item.localUrl ? Promise.resolve(localInfo(item)) : api.playInfo(acctId, item.ratingKey, forceTranscode, mediaId)).then(
      async (i) => {
        if (!live) return;
        setInfo(i);
        const sub = i.subtitles.find((s) => s.selected);
        if (sub) lastSub.current = sub.id;
        const offsetSec = startAt / 1000;
        const seekWhenReady = () => {
          if (!offsetSec) return;
          onMeta = () => {
            if (loadId.current === myLoad) el.currentTime = offsetSec;
          };
          el.addEventListener('loadedmetadata', onMeta, { once: true });
        };
        if (i.mode === 'hls' && !el.canPlayType('application/vnd.apple.mpegurl')) {
          const { default: Hls } = await import('hls.js'); // loaded only when needed
          if (!live) return;
          // The whole timeline is in the playlist, so start at the resume point and the clock
          // shows the real position. Plex converts from wherever the player asks.
          const h = new Hls({ startPosition: offsetSec, maxBufferLength: 60 });
          hls.current = h;
          h.on(Hls.Events.ERROR, (_e, d) => {
            if (d.fatal) setError(`Playback error (${d.details}).`);
          });
          h.loadSource(i.url);
          h.attachMedia(el);
        } else {
          el.src = i.url; // direct play, or Safari's own HLS
          seekWhenReady();
        }
        el.playbackRate = speed;
        el.play().catch(() => {});
      },
      (e) => live && setError(errMsg(e)),
    );
    return () => {
      live = false;
      // Never let this item's resume jump land on the next one.
      if (onMeta) el.removeEventListener('loadedmetadata', onMeta);
    };
  }, [acctId, item, startAt, forceTranscode, reload, mediaId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Stop the transcode session when leaving an item.
  useEffect(() => {
    const s = info?.session;
    const mode = info?.mode;
    return () => {
      if (s && mode === 'hls') api.stopPlayback(acctId, s).catch(() => {});
    };
  }, [info, acctId]);

  // Volume and speed are remembered between items and visits.
  useEffect(() => {
    const el = video.current!;
    const v = Number(localStorage.getItem('ppm.player.volume'));
    if (v >= 0 && v <= 1 && localStorage.getItem('ppm.player.volume') !== null) el.volume = v;
    el.muted = localStorage.getItem('ppm.player.muted') === '1';
    const save = () => {
      localStorage.setItem('ppm.player.volume', String(el.volume));
      localStorage.setItem('ppm.player.muted', el.muted ? '1' : '0');
    };
    el.addEventListener('volumechange', save);
    return () => el.removeEventListener('volumechange', save);
  }, []);

  const go = useCallback(
    (n: number, finishedCurrent = false) => {
      if (finishedCurrent && item) {
        if (item.ratingKey) api.setWatched(acctId, [item.ratingKey], true).then(() => onProgress?.(), () => {});
        if (item.localId) rememberPosition(item.localId, 0);
        setQueue((qs) => qs.map((x, i) => (i === index ? { ...x, viewCount: (x.viewCount ?? 0) + 1, viewOffset: undefined } : x)));
      } else if (item && (video.current?.currentTime ?? 0) > 5) {
        report('stopped');
      }
      if (n === index + 1 && n >= queue.length && upNext && item) {
        continueInto(upNext, finishedCurrent);
        return;
      }
      if (n < 0 || n >= queue.length) {
        if (finishedCurrent) notify(single ? 'Finished' : 'End of the playlist', 'ok');
        onClose();
        return;
      }
      setForceTranscode(false);
      retried.current = 0;
      // Pick the next item up where it was left, if it's partly watched.
      const q = queue[n];
      setStartAt(q.viewOffset && !isFinished(q) ? q.viewOffset : 0);
      setMediaId(rememberedVersion(q.ratingKey));
      setIndex(n);
    },
    [acctId, item, queue, report, onClose, onProgress, notify, index, upNext, single], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Element events: progress reports, auto-next.
  useEffect(() => {
    const el = video.current!;
    const onTime = () => {
      const t = el.currentTime;
      const pl = played.current;
      if (pl.last >= 0 && !el.paused && t > pl.last && t - pl.last < 2) pl.total += (t - pl.last) / (el.playbackRate || 1);
      pl.last = t;
      if (Date.now() - lastReport.current > REPORT_MS && !el.paused) report('playing');
    };
    const onPause = () => !el.ended && report('paused');
    const onPlay = () => report('playing');
    const onEnded = () => {
      const dur = durMs() / 1000;
      const genuine =
        played.current.total >= Math.min(20, (dur || 40) * 0.5) || // it really played
        Date.now() - userSeekAt.current < 4000 || // or the user jumped to the end
        nearEndLoad.current === loadId.current;
      if (!genuine) {
        // The browser said "ended" without the item playing (seen right after an item change).
        // Don't mark it watched or skip it: try again once, then stop with a message.
        const detail = { pos: Math.round(el.currentTime), dur: Math.round(dur), played: Math.round(played.current.total), loadAgeMs: Date.now() - loadStart.current, retry: retried.current, mode: info?.mode };
        api.playerLog(acctId, item.ratingKey, 'false-ended', detail).catch(() => {});
        if (retried.current < 1) {
          retried.current++;
          setReload((r) => r + 1);
        } else {
          el.pause();
          setError('This item stopped as soon as it started. Press ▶ to try again, or ⏭ to skip it.');
        }
        return;
      }
      report('stopped');
      if (autoNext) go(index + 1, true);
      else if (item.ratingKey) api.setWatched(acctId, [item.ratingKey], true).then(() => onProgress?.(), () => {});
    };
    el.addEventListener('timeupdate', onTime);
    el.addEventListener('pause', onPause);
    el.addEventListener('play', onPlay);
    el.addEventListener('ended', onEnded);
    return () => {
      el.removeEventListener('timeupdate', onTime);
      el.removeEventListener('pause', onPause);
      el.removeEventListener('play', onPlay);
      el.removeEventListener('ended', onEnded);
    };
  }, [report, autoNext, go, index, acctId, item, onProgress, info]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Switch from a single title to the chosen playlist, and play on from there. */
  const continueInto = async (c: UpNextChoice, finished: boolean) => {
    const cur = item;
    if (c.showKey) {
      // Carry on with the show: the queue becomes its episodes, so the one after keeps going too.
      try {
        const run = showRun(await api.leaves(acctId, c.showKey), cur);
        const { items: marked, target } = pickNext(run, cur, 'after', finished);
        if (!target) {
          notify(`That was the last episode of ${c.title}`, 'ok');
          onClose();
          return;
        }
        setQueue(marked);
        setTitle(c.title);
        setUpNext(null);
        setForceTranscode(false);
        setStartAt(target.offset);
        setMediaId(rememberedVersion(marked[target.index].ratingKey));
        setIndex(target.index);
      } catch (e) {
        notify(errMsg(e), 'error');
        onClose();
      }
      return;
    }
    try {
      const { playlist, items } = await api.playlist(acctId, c.playlistId);
      const { items: marked, target } = pickNext(items, cur, c.mode, finished);
      if (!target) {
        notify(`Nothing left to play in “${playlist.title}”`, 'ok');
        onClose();
        return;
      }
      setQueue(marked);
      setTitle(playlist.title);
      setUpNext(null);
      setForceTranscode(false);
      setStartAt(target.offset);
      setMediaId(rememberedVersion(marked[target.index].ratingKey));
      setIndex(target.index);
      notify(`Continuing with “${playlist.title}”`, 'ok');
    } catch (e) {
      notify(errMsg(e), 'error');
      onClose();
    }
  };

  const close = () => {
    if ((video.current?.currentTime ?? 0) > 5) report('stopped');
    if (fsElement()) exitFs();
    onProgress?.();
    onClose();
  };

  // ---- tracks

  /** Save the choice in Plex (for this profile) and reload at the same spot. */
  const chooseStreams = async (patch: { audioStreamID?: string; subtitleStreamID?: string }, message: string) => {
    if (!info) return;
    try {
      await api.setStreams(acctId, info.partId, patch);
      setStartAt(posMs());
      setForceTranscode(false);
      setReload((r) => r + 1);
      flash(message);
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };
  /** "Play Version": switch to another file of this title at the same spot, and remember it. */
  const chooseVersion = (id: string) => {
    if (!item || !info || id === info.mediaId) return;
    rememberVersion(item.ratingKey, id);
    const v = info.versions.find((x) => x.id === id);
    const pos = posMs();
    // Versions can differ in length (e.g. an extended cut); don't start past the new one's end.
    setStartAt(v?.duration && pos > v.duration - 5000 ? 0 : pos);
    setForceTranscode(false);
    setMediaId(id);
    setShowVersions(false);
    flash(`Version ${(v?.index ?? 0) + 1}${v ? ` · ${versionLabel(v)}` : ''}`);
  };
  const subTitle = (id: string) => info?.subtitles.find((s) => s.id === id)?.title ?? 'Subtitles';
  const setSubtitle = (id: string) => {
    if (id) lastSub.current = id;
    chooseStreams({ subtitleStreamID: id || '0' }, id ? `Subtitles: ${subTitle(id)}` : 'Subtitles off');
  };
  const toggleSubtitles = () => {
    if (!info?.subtitles.length) return flash('No subtitles for this one');
    const on = info.subtitles.find((s) => s.selected);
    if (on) setSubtitle('');
    else {
      const pick = info.subtitles.find((s) => s.id === lastSub.current) ?? info.subtitles.find((s) => /^en/.test(s.language ?? '') && !s.forced) ?? info.subtitles[0];
      setSubtitle(pick.id);
    }
  };
  const setAudio = (id: string) => chooseStreams({ audioStreamID: id }, `Audio: ${info?.audio.find((a) => a.id === id)?.title ?? ''}`);
  const cycleAudio = () => {
    if (!info || info.audio.length < 2) return flash('Only one audio track');
    const n = info.audio.findIndex((a) => a.selected);
    setAudio(info.audio[(n + 1) % info.audio.length].id);
  };
  const changeSpeed = (s: number) => {
    setSpeed(s);
    localStorage.setItem('ppm.player.speed', String(s));
    if (video.current) video.current.playbackRate = s;
    flash(`Speed ${s}×`);
  };

  // A video that won't get going (e.g. Plex can't convert from this point) shouldn't just load
  // forever: after a while, say so and offer to start over.
  useEffect(() => {
    const el = video.current!;
    const tick = setInterval(() => {
      const t = el.currentTime;
      const moving = !el.paused && !el.seeking && el.readyState >= 3 && t !== lastPos.current;
      lastPos.current = t;
      if (moving || (el.paused && !el.seeking)) {
        lastProgress.current = Date.now(); // playing, or deliberately paused
        if (moving && stalledRef.current !== null) setStalled((stalledRef.current = null));
        return;
      }
      if (stalledRef.current === null && Date.now() - lastProgress.current > STALL_MS) {
        setStalled((stalledRef.current = t));
        if (item) {
          api.playerLog(acctId, item.ratingKey, 'stalled', { pos: Math.round(t), mode: info?.mode, readyState: el.readyState, seeking: el.seeking }).catch(() => {});
        }
      }
    }, 1000);
    return () => clearInterval(tick);
  }, [acctId, item, info?.mode]);
  const canManage = useCanManageLibrary();
  const canOptimize = canManage && !!item?.ratingKey && !item.localUrl;
  /** For files that stall: ask Plex for an easy-to-play copy, which the player then uses by itself. */
  const optimizeThis = () => {
    if (!item || !confirm(`Have Plex make an easy-to-play copy of “${item.displayTitle}” (Optimized for TV, 1080p)?\n\nIt's kept next to the original and uses extra disk space. Plex works on it in the background; once it's done, Plex Manager plays that copy automatically.`)) return;
    api.optimize(acctId, item.ratingKey, 'tv').then(
      () => notify('Plex will optimize it. Check progress with Optimize… on the title.', 'ok'),
      (e) => notify(errMsg(e), 'error'),
    );
  };
  /** Load this item again from a given spot (ms). */
  const restartAt = (ms: number) => {
    setStalled((stalledRef.current = null));
    lastProgress.current = Date.now();
    setStartAt(ms);
    setReload((r) => r + 1);
  };

  // ---- shortcuts

  const seekBy = (sec: number) => {
    const el = video.current;
    if (!el) return;
    const total = Number.isFinite(el.duration) && el.duration ? el.duration : durMs() / 1000 || Infinity;
    userSeek(Math.max(0, Math.min(total - 1, el.currentTime + sec)));
    flash(`${sec > 0 ? '+' : '−'}${Math.abs(sec)} s · ${fmtClock(el.currentTime * 1000)}`);
  };
  /** Move to a spot the user asked for. */
  const userSeek = (sec: number) => {
    const el = video.current;
    if (!el) return;
    const total = Number.isFinite(el.duration) && el.duration ? el.duration : durMs() / 1000;
    userSeekAt.current = Date.now();
    lastProgress.current = Date.now(); // give the new spot its own 15 seconds
    if (total && total - sec < 60) nearEndLoad.current = loadId.current;
    el.currentTime = sec;
  };
  const fps = () => info?.fps || 24;
  /** One frame back or forward. Pauses first: stepping only makes sense on a still picture. */
  const stepFrame = (dir: 1 | -1) => {
    const el = video.current;
    if (!el) return;
    if (!el.paused) el.pause();
    const f = fps();
    const frame = Math.floor(el.currentTime * f + 1e-3);
    const target = Math.max(0, (frame + dir + 0.25) / f);
    userSeek(target);
    flash(`${dir > 0 ? '▸' : '◂'} ${timecode(target, f)}`);
  };
  const chapters = info?.chapters ?? [];
  const chapterAt = (sec: number) => [...chapters].reverse().find((c) => c.start / 1000 <= sec + 0.01);
  const stepChapter = (dir: 1 | -1) => {
    const el = video.current;
    if (!el) return;
    if (chapters.length < 2) return flash('No chapters in this file');
    const t = el.currentTime;
    // Back goes to the start of this chapter, or the previous one if we're just past its start.
    const to = dir > 0 ? chapters.find((c) => c.start / 1000 > t + 0.5) : ([...chapters].reverse().find((c) => c.start / 1000 <= t - 3) ?? chapters[0]);
    if (!to) return flash('This is the last chapter');
    userSeek(to.start / 1000);
    flash(`${to.title} · ${fmtClock(to.start)}`);
  };

  /** Copy the picture on screen to the clipboard (or save it, where the browser won't allow copying). */
  const copyFrame = () => {
    const el = video.current;
    if (!el || !el.videoWidth) return flash('No picture to copy yet');
    const c = document.createElement('canvas');
    c.width = el.videoWidth;
    c.height = el.videoHeight;
    try {
      c.getContext('2d')!.drawImage(el, 0, 0, c.width, c.height);
    } catch {
      return flash("Couldn't read this frame");
    }
    const name = `${item ? label(item) : 'Frame'} ${timecode(el.currentTime, fps()).replace(/[:.]/g, '-')}.png`.replace(/[\\/:*?"<>|]/g, '');
    const blob = new Promise<Blob>((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error('No image'))), 'image/png'));
    const save = () =>
      blob.then((b) => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(b);
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      });
    if (window.isSecureContext && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
      navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(
        () => flash('📋 Frame copied'),
        () => save().then(() => flash("Couldn't copy, so it was saved as a picture")),
      );
    } else {
      save().then(() => flash('Saved as a picture (copying needs the https address)'));
    }
  };

  // ---- seek-bar preview: Plex's thumbnails, else a frame from a hidden copy (direct play), else the chapter image

  const pumpScrub = () => {
    const v = scrubVid.current;
    if (!v || scrubBusy.current || scrubWant.current === null || v.readyState < 1) return;
    scrubBusy.current = true;
    v.currentTime = scrubWant.current;
    scrubWant.current = null;
  };
  const onScrubSeeked = () => {
    const v = scrubVid.current;
    scrubBusy.current = false;
    if (v?.videoWidth) {
      const c = document.createElement('canvas');
      c.width = 240;
      c.height = Math.round((240 * v.videoHeight) / v.videoWidth);
      try {
        c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
        setHoverImg(c.toDataURL('image/jpeg', 0.75));
      } catch {
        /* leave the last picture */
      }
    }
    pumpScrub();
  };
  useEffect(() => {
    setScrubOn(false);
    setHoverImg('');
    scrubWant.current = null;
    scrubBusy.current = false;
  }, [info?.url]);
  const hoverSec = hover ? Math.floor(hover.t) : null;
  useEffect(() => {
    if (hoverSec === null || !info) return;
    if (info.previewThumbs) return setHoverImg(`${info.previewThumbs}${Math.floor(hoverSec / 2) * 2000}`);
    if (info.mode === 'direct') {
      setScrubOn(true);
      scrubWant.current = hoverSec;
      pumpScrub();
      return;
    }
    const ch = chapterAt(hoverSec);
    setHoverImg(ch?.thumb ? (thumbUrl(acctId, ch.thumb, 240, 135) ?? '') : '');
  }, [hoverSec, info]); // eslint-disable-line react-hooks/exhaustive-deps
  const fsElement = () => document.fullscreenElement ?? (document as any).webkitFullscreenElement;
  const exitFs = () => (document.exitFullscreen ? document.exitFullscreen().catch(() => {}) : (document as any).webkitExitFullscreen?.());
  const toggleFullscreen = () => {
    if (fsElement()) exitFs();
    else {
      const el = stage.current as any;
      if (el?.requestFullscreen) el.requestFullscreen().catch(() => {});
      else el?.webkitRequestFullscreen?.();
    }
  };

  /** Show the controls and pointer, then hide them again after a quiet spell while playing. */
  const poke = useCallback(() => {
    setIdle(false);
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => {
      const el = video.current;
      if (el && !el.paused && !overControls.current) setIdle(true);
    }, 2500);
  }, []);

  // Mirror the element's state for the overlay, and track full screen.
  useEffect(() => {
    const el = video.current!;
    const sync = () => {
      setPaused(el.paused);
      setTime(el.currentTime);
      setVol(el.volume);
      setMuted(el.muted);
      const b = el.buffered;
      setBuffered(b.length ? b.end(b.length - 1) : 0);
    };
    const onPause = () => {
      sync();
      setIdle(false); // keep the controls up while paused
      clearTimeout(idleTimer.current);
    };
    const onPlay = () => {
      sync();
      poke();
    };
    const onPlaying = () => setError(''); // e.g. after "Press ▶ to try again"
    const evs = ['timeupdate', 'progress', 'volumechange', 'loadedmetadata', 'durationchange', 'seeked'];
    evs.forEach((e) => el.addEventListener(e, sync));
    el.addEventListener('pause', onPause);
    el.addEventListener('play', onPlay);
    el.addEventListener('playing', onPlaying);
    const onFs = () => {
      setIsFs(!!fsElement());
      poke();
    };
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('webkitfullscreenchange', onFs);
    return () => {
      evs.forEach((e) => el.removeEventListener(e, sync));
      el.removeEventListener('pause', onPause);
      el.removeEventListener('play', onPlay);
      el.removeEventListener('playing', onPlaying);
      document.removeEventListener('fullscreenchange', onFs);
      document.removeEventListener('webkitfullscreenchange', onFs);
      clearTimeout(idleTimer.current);
    };
  }, [poke]); // eslint-disable-line react-hooks/exhaustive-deps

  const togglePlay = () => {
    const el = video.current;
    if (!el) return;
    if (el.paused) el.play().catch(() => {});
    else el.pause();
  };
  /** One click plays/pauses, a double click toggles full screen (without also pausing). */
  const onVideoClick = () => {
    clearTimeout(clickTimer.current);
    clickTimer.current = setTimeout(togglePlay, 220);
  };
  const onVideoDoubleClick = () => {
    clearTimeout(clickTimer.current);
    toggleFullscreen();
  };
  /** Controls shouldn't keep focus (no focus box, and the keyboard shortcuts keep working). */
  const noFocus = (e: { currentTarget: HTMLElement }) => e.currentTarget.blur();
  const toggleQueue = () => {
    setShowQueue((q) => {
      localStorage.setItem('ppm.player.queue', q ? '0' : '1');
      return !q;
    });
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && ['INPUT', 'SELECT', 'TEXTAREA'].includes(t.tagName) && !['checkbox', 'range'].includes(t.getAttribute('type') ?? '')) return;
      poke();
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.code === 'KeyC' && !String(window.getSelection() ?? '')) {
        e.preventDefault();
        copyFrame();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const el = video.current;
      if (!el) return;
      // Shifted punctuation by physical key too, for keyboard layouts that don't report '>', '<', '?'.
      const key = e.shiftKey && e.code === 'Period' ? '>' : e.shiftKey && e.code === 'Comma' ? '<' : e.shiftKey && e.code === 'Slash' ? '?' : e.key;
      const handled = () => {
        e.preventDefault();
        e.stopPropagation();
      };
      if (key === 'Escape') {
        handled();
        if (help) setHelp(false);
        else if (showVersions) setShowVersions(false);
        else if (fsElement()) exitFs();
        else close();
      } else if (key === ' ' || key === 'k' || key === 'K') {
        handled();
        if (el.paused) el.play().catch(() => {});
        else el.pause();
        flash(el.paused ? '⏸ Paused' : '▶ Playing');
      } else if (key === 'f' || key === 'F') {
        handled();
        toggleFullscreen();
      } else if (key === 'm' || key === 'M') {
        handled();
        el.muted = !el.muted;
        flash(el.muted ? '🔇 Muted' : `🔊 ${Math.round(el.volume * 100)}%`);
      } else if (e.shiftKey && (key === 'ArrowLeft' || key === 'ArrowRight')) {
        handled();
        seekBy(key === 'ArrowLeft' ? -1 : 1);
      } else if (!e.shiftKey && (e.code === 'Comma' || e.code === 'Period' || key === ',' || key === '.')) {
        handled();
        stepFrame(e.code === 'Comma' || key === ',' ? -1 : 1);
      } else if (key === 'Home' || key === 'End') {
        handled();
        const total = Number.isFinite(el.duration) && el.duration ? el.duration : durMs() / 1000;
        userSeek(key === 'Home' ? 0 : Math.max(0, total - Math.min(10, total / 4)));
        flash(key === 'Home' ? '⏮ Start' : `Near the end · ${fmtClock(el.currentTime * 1000)}`);
      } else if (key === '[' || key === ']' || e.code === 'BracketLeft' || e.code === 'BracketRight') {
        handled();
        stepChapter(key === '[' || e.code === 'BracketLeft' ? -1 : 1);
      } else if (e.shiftKey && (key === 'C' || key === 'c')) {
        handled();
        copyFrame();
      } else if (key === 'ArrowLeft' || key === 'j' || key === 'J') {
        handled();
        seekBy(-10);
      } else if (key === 'ArrowRight' || key === 'l' || key === 'L') {
        handled();
        seekBy(30);
      } else if (key === 'ArrowUp' || key === 'ArrowDown') {
        handled();
        el.muted = false;
        el.volume = Math.max(0, Math.min(1, Math.round((el.volume + (key === 'ArrowUp' ? 0.1 : -0.1)) * 10) / 10));
        flash(`🔊 ${Math.round(el.volume * 100)}%`);
      } else if (/^[0-9]$/.test(key) && !e.shiftKey) {
        handled();
        const total = Number.isFinite(el.duration) && el.duration ? el.duration : durMs() / 1000;
        if (total) {
          userSeek((total * Number(key)) / 10);
          flash(`${Number(key) * 10}% · ${fmtClock(el.currentTime * 1000)}`);
        }
      } else if (key === 'c' || key === 'C') {
        handled();
        toggleSubtitles();
      } else if (key === 'a' || key === 'A') {
        handled();
        cycleAudio();
      } else if (key === '>' || key === '<') {
        handled();
        const n = SPEEDS.indexOf(el.playbackRate);
        const next = SPEEDS[Math.max(0, Math.min(SPEEDS.length - 1, (n < 0 ? 2 : n) + (key === '>' ? 1 : -1)))];
        changeSpeed(next);
      } else if (e.shiftKey && (key === 'N' || key === 'n')) {
        handled();
        go(index + 1, durMs() > 0 && posMs() / durMs() > 0.9);
      } else if (e.shiftKey && (key === 'P' || key === 'p')) {
        handled();
        go(index - 1);
      } else if (key === 'i' || key === 'I') {
        handled();
        setShowVersions((x) => !x);
      } else if (key === 'q' || key === 'Q') {
        handled();
        toggleQueue();
      } else if (key === '?') {
        handled();
        setHelp((h) => !h);
      }
    };
    window.addEventListener('keydown', k, true); // before the <video> element's own key handling
    return () => window.removeEventListener('keydown', k, true);
  });

  // Save the resume point if the tab is closed mid-play.
  useEffect(() => {
    const bye = () => {
      if (item?.ratingKey && (video.current?.currentTime ?? 0) > 5) {
        navigator.sendBeacon?.(
          `/api/a/${encodeURIComponent(acctId)}/play/${item.ratingKey}/timeline`,
          new Blob([JSON.stringify({ state: 'stopped', time: posMs(), duration: durMs() })], { type: 'application/json' }),
        );
      }
    };
    window.addEventListener('pagehide', bye);
    return () => window.removeEventListener('pagehide', bye);
  });

  const toggleAuto = () => {
    setAutoNext(!autoNext);
    localStorage.setItem('ppm.autonext', autoNext ? '0' : '1');
  };

  const selSub = info?.subtitles.find((s) => s.selected)?.id ?? '';
  const selAudio = info?.audio.find((a) => a.selected)?.id ?? info?.audio[0]?.id ?? '';

  return (
    <div className="player">
      <div className="player-top">
        <button onClick={close} title="Close (Esc)">✕ Close</button>
        <div className="grow ellipsis">
          {title && <span className="muted">{title} · </span>}
          <strong>{item ? label(item) : ''}</strong>
          {!single && <span className="muted small"> · {index + 1} of {queue.length}</span>}
          {single && upNext && <span className="muted small"> · then “{upNext.title}”</span>}
        </div>
        <button onClick={() => go(index - 1)} disabled={index === 0} title="Previous (Shift+P)">⏮</button>
        <button onClick={() => go(index + 1, durMs() > 0 && posMs() / durMs() > 0.9)} disabled={index >= queue.length - 1 && !upNext} title={single && upNext ? `Continue with “${upNext.title}” (Shift+N)` : 'Next (Shift+N)'}>⏭</button>
        <label className="small nowrap" title="Play the next item when this one ends">
          <input type="checkbox" checked={autoNext} onChange={toggleAuto} /> Auto-next
        </label>
        <button className={showQueue ? 'on' : ''} onClick={toggleQueue} title="Queue (Q)">☰</button>
        <button onClick={() => setHelp(!help)} title="Keyboard shortcuts (?)">?</button>
      </div>
      <div className="player-body">
        <div
          className={`player-video ${idle ? 'idle' : ''}`}
          ref={stage}
          onMouseMove={poke}
          onTouchStart={poke}
        >
          <div className="pv-wrap">
          <video ref={video} autoPlay playsInline onClick={onVideoClick} onDoubleClick={onVideoDoubleClick}>
            {info?.sidecar && <track key={info.sidecar} kind="subtitles" src={info.sidecar} srcLang={info.subtitles.find((s) => s.selected)?.language ?? 'en'} label="Subtitles" default />}
          </video>
          {scrubOn && info?.mode === 'direct' && (
            <video
              ref={scrubVid}
              className="scrub-vid"
              src={info.url}
              muted
              playsInline
              preload="metadata"
              onLoadedMetadata={pumpScrub}
              onSeeked={onScrubSeeked}
              onError={() => (scrubBusy.current = false)}
            />
          )}
          {osd && <div className="player-osd">{osd}</div>}
          <div className={`pc ${idle ? 'hide' : ''}`}>
            {isFs && (
              <div className="pc-top">
                {title && <span className="muted">{title} · </span>}
                <strong>{item ? label(item) : ''}</strong>
              </div>
            )}
            <div className="pc-bottom" onMouseEnter={() => (overControls.current = true)} onMouseLeave={() => ((overControls.current = false), poke())}>
              {(() => {
                const total = Number.isFinite(video.current?.duration) && video.current?.duration ? video.current.duration : durMs() / 1000;
                const pct = (x: number) => (total ? Math.min(100, (x / total) * 100) : 0);
                return (
                  <>
                    <div
                      className="pc-seekwrap"
                      onPointerMove={(e) => {
                        const r = e.currentTarget.getBoundingClientRect();
                        const f = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
                        setHover(total ? { pct: f * 100, t: f * total } : null);
                      }}
                      onPointerLeave={() => setHover(null)}
                    >
                    <input
                      type="range"
                      className="pc-seek"
                      min={0}
                      max={total || 1}
                      step={0.5}
                      value={Math.min(time, total || 1)}
                      onPointerDown={() => (seekLoad.current = loadId.current)}
                      onChange={(e) => {
                        // Only a drag that started on this item moves it (not one still held from the last).
                        if (seekLoad.current !== loadId.current) return;
                        userSeek(Number(e.target.value));
                        setTime(Number(e.target.value));
                      }}
                      onPointerUp={(e) => ((seekLoad.current = -1), noFocus(e))}
                      aria-label="Position"
                      style={{ '--played': `${pct(time)}%`, '--buffered': `${pct(buffered)}%` } as React.CSSProperties}
                    />
                    {total > 0 && chapters.slice(1).map((c) => (
                      <span key={c.index} className="pc-chap" style={{ left: `${pct(c.start / 1000)}%` }} title={c.title} />
                    ))}
                    {hover && (
                      <div className="pc-preview" style={{ left: `clamp(${hoverImg ? 100 : 40}px, ${hover.pct}%, calc(100% - ${hoverImg ? 100 : 40}px))` }}>
                        {hoverImg && <img src={hoverImg} alt="" onError={(e) => (e.currentTarget.style.display = 'none')} onLoad={(e) => (e.currentTarget.style.display = '')} />}
                        <div>
                          {fmtClock(Math.floor(hover.t) * 1000)}
                          {chapters.length > 1 && chapterAt(hover.t) ? <span className="pc-preview-ch"> · {chapterAt(hover.t)!.title}</span> : null}
                        </div>
                      </div>
                    )}
                    </div>
                    <div className="pc-row">
                      {queue.length > 1 && (
                        <button onClick={() => go(index - 1)} onMouseUp={noFocus} disabled={index === 0} title="Previous (Shift+P)">⏮</button>
                      )}
                      <button onClick={() => seekBy(-10)} onMouseUp={noFocus} title="Back 10 seconds (←)">↺ 10</button>
                      <button className="pc-play" onClick={togglePlay} onMouseUp={noFocus} title="Play / pause (Space)">{paused ? '▶' : '⏸'}</button>
                      <button onClick={close} onMouseUp={noFocus} title="Stop and close the player (Esc)">⏹</button>
                      <button onClick={() => seekBy(30)} onMouseUp={noFocus} title="Forward 30 seconds (→)">30 ↻</button>
                      {(queue.length > 1 || upNext) && (
                        <button onClick={() => go(index + 1, durMs() > 0 && posMs() / durMs() > 0.9)} onMouseUp={noFocus} disabled={index >= queue.length - 1 && !upNext} title="Next (Shift+N)">⏭</button>
                      )}
                      <button onClick={() => video.current && (video.current.muted = !video.current.muted)} onMouseUp={noFocus} title="Mute (M)">
                        {muted || vol === 0 ? '🔇' : vol < 0.5 ? '🔉' : '🔊'}
                      </button>
                      <input
                        type="range"
                        className="pc-vol"
                        min={0}
                        max={1}
                        step={0.05}
                        value={muted ? 0 : vol}
                        onChange={(e) => {
                          if (!video.current) return;
                          video.current.muted = false;
                          video.current.volume = Number(e.target.value);
                        }}
                        onPointerUp={noFocus}
                        aria-label="Volume"
                      />
                      <span className="pc-time">{fmtClock(time * 1000)} / {fmtClock(total * 1000)}</span>
                      <span className="spacer" />
                      {info && info.subtitles.length > 0 && (
                        <select value={selSub} onChange={(e) => (setSubtitle(e.target.value), e.target.blur())} title="Subtitles (C)" aria-label="Subtitles">
                          <option value="">CC off</option>
                          {info.subtitles.map((x) => (
                            <option key={x.id} value={x.id}>
                              CC: {x.title}{x.forced ? ' (forced)' : ''}{x.external ? ' · file' : ''}
                            </option>
                          ))}
                        </select>
                      )}
                      {info && info.audio.length > 1 && (
                        <select value={selAudio} onChange={(e) => (setAudio(e.target.value), e.target.blur())} title="Audio track (A)" aria-label="Audio track">
                          {info.audio.map((a) => (
                            <option key={a.id} value={a.id}>🔊 {a.title}</option>
                          ))}
                        </select>
                      )}
                      <select value={speed} onChange={(e) => (changeSpeed(Number(e.target.value)), e.target.blur())} title="Speed (Shift+< / >)" aria-label="Speed">
                        {SPEEDS.map((x) => (
                          <option key={x} value={x}>{x}×</option>
                        ))}
                      </select>
                      {info && info.versions.length > 1 && (
                        <select value={info.mediaId} onChange={(e) => (chooseVersion(e.target.value), e.target.blur())} title="Play version" aria-label="Version">
                          {info.versions.map((v) => (
                            <option key={v.id} value={v.id}>Version {v.index + 1}: {versionLabel(v)}</option>
                          ))}
                        </select>
                      )}
                      <button onClick={copyFrame} onMouseUp={noFocus} title="Copy this frame (Shift+C)">📷</button>
                      <button className={showVersions ? 'on' : ''} onClick={() => setShowVersions((x) => !x)} onMouseUp={noFocus} title="File and version info (I)">ⓘ</button>
                      <button onClick={toggleFullscreen} onMouseUp={noFocus} title="Full screen (F)">{isFs ? '🗗' : '⛶'}</button>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
          {showVersions && info && (
            <div className="player-help" onClick={() => setShowVersions(false)}>
              <div className="player-help-box versions-box" onClick={(e) => e.stopPropagation()}>
                <div className="version-title">
                  <strong>{item ? label(item) : ''}</strong>
                  <span className="muted small">{info.versions.length > 1 ? `${info.versions.length} versions` : '1 version'} · {info.mode === 'direct' ? 'playing directly' : 'converted by Plex'}</span>
                </div>
                <VersionList versions={info.versions} current={info.mediaId} onPick={(v) => chooseVersion(v.id)} />
                <button onClick={() => setShowVersions(false)}>Close</button>
              </div>
            </div>
          )}
          {help && (
            <div className="player-help" onClick={() => setHelp(false)}>
              <div className="player-help-box" onClick={(e) => e.stopPropagation()}>
                <strong>Keyboard shortcuts</strong>
                <table>
                  <tbody>
                    {SHORTCUTS.map(([k, d]) => (
                      <tr key={k}><td><kbd>{k}</kbd></td><td>{d}</td></tr>
                    ))}
                  </tbody>
                </table>
                <button onClick={() => setHelp(false)}>Close</button>
              </div>
            </div>
          )}
          {stalled !== null && !error && (
            <div className="banner error player-error">
              {info?.mode === 'hls'
                ? `Plex hasn't started converting this at ${fmtClock(stalled * 1000)}.`
                : `This isn't playing at ${fmtClock(stalled * 1000)}.`}{' '}
              {stalled > 5 && (
                <>
                  <button className="link" onClick={() => restartAt(0)}>▶ Play from the start</button>
                  {' · '}
                </>
              )}
              <button className="link" onClick={() => restartAt(Math.round(stalled * 1000))}>Try again</button>
              {canOptimize && (
                <>
                  {' · '}
                  <button className="link" onClick={optimizeThis} title="Have Plex make an easy-to-play copy of this title">Have Plex optimize it</button>
                </>
              )}
              {' · '}
              <button className="link" onClick={() => ((lastProgress.current = Date.now()), setStalled((stalledRef.current = null)))}>Keep waiting</button>
            </div>
          )}
          {error && (
            <div className="banner error player-error">
              {error}
              {info?.mode === 'direct' && !forceTranscode && !item?.localUrl && (
                <button className="link" onClick={() => setForceTranscode(true)}>Try converting it instead</button>
              )}
            </div>
          )}
          </div>
          {info && (
            <div className="player-meta muted small">
              {item?.localUrl ? (item.localId ? 'Copy in this browser' : item.ratingKey ? 'Downloaded copy' : 'File on this computer') : info.mode === 'direct' ? 'Direct play' : 'Converted by Plex'} · {[info.container, info.videoCodec, info.audioCodec].filter(Boolean).join(' / ')}
              {info.burnedSubtitle && ' · subtitles drawn in by Plex'}
              {info.mode === 'direct' && !forceTranscode && !item?.localUrl && (
                <> · <button className="link" onClick={() => (setStartAt(posMs()), setForceTranscode(true))}>no picture or sound? convert it</button></>
              )}
              {' · '}<button className="link" onClick={() => setHelp(true)}>shortcuts (?)</button>
            </div>
          )}
        </div>
        {showQueue && single && item && !item.localUrl && (
          <div className="player-queue">
            <UpNext acctId={acctId} item={item} choice={upNext} onChoice={setUpNext} />
          </div>
        )}
        {showQueue && !single && (
          <div className="player-queue">
            {queue.map((q, n) => (
              <button key={`${q.ratingKey}-${n}`} className={`pq-item ${n === index ? 'on' : ''}`} onClick={() => n !== index && go(n)}>
                <span className="muted small pq-n">{n + 1}</span>
                <Thumb acct={acctId} path={q.thumb} w={28} h={42} />
                <span className="grow">
                  <span className="ellipsis pq-title">{label(q)}</span>
                  <span className="muted small">
                    {q.viewCount ? '✓ watched' : q.viewOffset ? `at ${fmtClock(q.viewOffset)}` : ''}
                    {q.duration ? ` ${q.viewCount || q.viewOffset ? '· ' : ''}${fmtDuration(q.duration)}` : ''}
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
