import { useCallback, useEffect, useRef, useState } from 'react';
import type Hls from 'hls.js';
import { api, errMsg } from '../api';
import { useApp } from '../ctx';
import type { Item } from '../types';
import { Thumb } from './Thumb';
import { fmtClock, fmtDuration } from '../util';
import { isFinished } from '../resume';

export interface PlayRequest {
  queue: Item[];
  index: number;
  /** Milliseconds into queue[index]. */
  offset: number;
  /** Shown in the header, e.g. the playlist name. */
  title?: string;
}

const REPORT_MS = 10_000;
const pad = (n?: number) => String(n ?? 0).padStart(2, '0');
const label = (i: Item) => (i.type === 'episode' ? `${i.grandparentTitle} · S${pad(i.parentIndex)}E${pad(i.index)} · ${i.title}` : i.title);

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
  const hls = useRef<Hls | null>(null);
  const [index, setIndex] = useState(req.index);
  const [startAt, setStartAt] = useState(req.offset);
  const [info, setInfo] = useState<{ mode: string; session: string; duration?: number; container?: string; videoCodec?: string; audioCodec?: string } | null>(null);
  const [error, setError] = useState('');
  const [autoNext, setAutoNext] = useState(() => localStorage.getItem('ppm.autonext') !== '0');
  const [forceTranscode, setForceTranscode] = useState(false);
  const [showQueue, setShowQueue] = useState(true);
  const lastReport = useRef(0);
  const [queue, setQueue] = useState(req.queue);
  const item = queue[index];
  // HLS from the transcoder starts at the offset, so the element's clock is relative to it.
  const base = useRef(0);

  const posMs = () => Math.round(((video.current?.currentTime ?? 0) + base.current) * 1000);
  const durMs = () => info?.duration ?? item?.duration ?? Math.round((video.current?.duration || 0) * 1000);

  const report = useCallback(
    (state: 'playing' | 'paused' | 'stopped') => {
      if (!item) return;
      // Nothing useful to say in the first moments (and "0:00" could wipe a resume point
      // before the player has jumped to it).
      if (posMs() < 2000) return;
      lastReport.current = Date.now();
      api.timeline(acctId, item.ratingKey, state, posMs(), durMs()).catch(() => {});
    },
    [acctId, item, info], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Load the current item.
  useEffect(() => {
    if (!item) return;
    let live = true;
    setError('');
    setInfo(null);
    const el = video.current!;
    hls.current?.destroy();
    hls.current = null;
    el.removeAttribute('src');
    el.load();
    api.playInfo(acctId, item.ratingKey, forceTranscode).then(
      async (i) => {
        if (!live) return;
        setInfo(i);
        const offsetSec = startAt / 1000;
        if (i.mode === 'hls') {
          // Ask the transcoder to start at the resume point.
          base.current = offsetSec;
          const src = offsetSec ? `${i.url}&offset=${offsetSec.toFixed(1)}` : i.url;
          if (el.canPlayType('application/vnd.apple.mpegurl')) el.src = src; // Safari plays HLS natively
          else {
            const { default: Hls } = await import('hls.js'); // loaded only when needed
            if (!live) return;
            const h = new Hls({ startPosition: 0, maxBufferLength: 60 });
            hls.current = h;
            h.on(Hls.Events.ERROR, (_e, d) => {
              if (d.fatal) setError(`Playback error (${d.details}).`);
            });
            h.loadSource(src);
            h.attachMedia(el);
          }
        } else {
          base.current = 0;
          el.src = i.url;
          if (offsetSec) el.addEventListener('loadedmetadata', () => (el.currentTime = offsetSec), { once: true });
        }
        el.play().catch(() => {});
      },
      (e) => live && setError(errMsg(e)),
    );
    return () => {
      live = false;
    };
  }, [acctId, item, startAt, forceTranscode]); // eslint-disable-line react-hooks/exhaustive-deps

  // Stop the transcode session when leaving an item.
  useEffect(() => {
    const s = info?.session;
    const mode = info?.mode;
    return () => {
      if (s && mode === 'hls') api.stopPlayback(acctId, s).catch(() => {});
    };
  }, [info, acctId]);

  const go = useCallback(
    (n: number, finishedCurrent = false) => {
      if (finishedCurrent && item) {
        api.setWatched(acctId, [item.ratingKey], true).then(() => onProgress?.(), () => {});
        setQueue((qs) => qs.map((x, i) => (i === index ? { ...x, viewCount: (x.viewCount ?? 0) + 1, viewOffset: undefined } : x)));
      } else if (item && (video.current?.currentTime ?? 0) > 5) {
        report('stopped');
      }
      if (n < 0 || n >= queue.length) {
        if (finishedCurrent) notify('End of the playlist', 'ok');
        onClose();
        return;
      }
      setForceTranscode(false);
      // Pick the next item up where it was left, if it's partly watched.
      const q = queue[n];
      setStartAt(q.viewOffset && !isFinished(q) ? q.viewOffset : 0);
      setIndex(n);
    },
    [acctId, item, queue, report, onClose, onProgress, notify],
  );

  // Element events: progress reports, auto-next.
  useEffect(() => {
    const el = video.current!;
    const onTime = () => {
      if (Date.now() - lastReport.current > REPORT_MS && !el.paused) report('playing');
    };
    const onPause = () => !el.ended && report('paused');
    const onPlay = () => report('playing');
    const onEnded = () => {
      report('stopped');
      if (autoNext) go(index + 1, true);
      else api.setWatched(acctId, [item.ratingKey], true).then(() => onProgress?.(), () => {});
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
  }, [report, autoNext, go, index, acctId, item, onProgress]);

  const close = () => {
    if ((video.current?.currentTime ?? 0) > 5) report('stopped');
    onProgress?.();
    onClose();
  };

  // Keys: Escape closes, Shift+N / Shift+P next/previous.
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if (e.shiftKey && e.key.toLowerCase() === 'n') go(index + 1);
      else if (e.shiftKey && e.key.toLowerCase() === 'p') go(index - 1);
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  // Save the resume point if the tab is closed mid-play.
  useEffect(() => {
    const bye = () => {
      if (item && (video.current?.currentTime ?? 0) > 5) {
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

  return (
    <div className="player">
      <div className="player-top">
        <button onClick={close} title="Close (Esc)">✕ Close</button>
        <div className="grow ellipsis">
          {req.title && <span className="muted">{req.title} · </span>}
          <strong>{item ? label(item) : ''}</strong>
          <span className="muted small"> · {index + 1} of {queue.length}</span>
        </div>
        <button onClick={() => go(index - 1)} disabled={index === 0} title="Previous (Shift+P)">⏮ Prev</button>
        <button onClick={() => go(index + 1, durMs() > 0 && posMs() / durMs() > 0.9)} disabled={index >= queue.length - 1} title="Next (Shift+N)">Next ⏭</button>
        <label className="small nowrap">
          <input type="checkbox" checked={autoNext} onChange={toggleAuto} /> Play next automatically
        </label>
        <button className={showQueue ? 'on' : ''} onClick={() => setShowQueue(!showQueue)}>☰ Queue</button>
      </div>
      <div className="player-body">
        <div className="player-video">
          <video ref={video} controls autoPlay playsInline />
          {error && (
            <div className="banner error player-error">
              {error}
              {info?.mode === 'direct' && !forceTranscode && (
                <button className="link" onClick={() => setForceTranscode(true)}>Try converting it instead</button>
              )}
            </div>
          )}
          {info && (
            <div className="player-meta muted small">
              {info.mode === 'direct' ? 'Direct play' : 'Converted by Plex'} · {[info.container, info.videoCodec, info.audioCodec].filter(Boolean).join(' / ')}
              {info.mode === 'direct' && !forceTranscode && (
                <> · <button className="link" onClick={() => (setStartAt(posMs()), setForceTranscode(true))}>no picture or sound? convert it</button></>
              )}
            </div>
          )}
        </div>
        {showQueue && (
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
