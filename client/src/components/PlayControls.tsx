import { useEffect, useMemo, useState } from 'react';
import { api, errMsg } from '../api';
import { useApp } from '../ctx';
import type { CastTarget, Item } from '../types';
import { afterLastWatched, firstUnfinished, type ResumePoint } from '../resume';
import { fmtClock } from '../util';
import { Modal } from './Modal';

const pad = (n?: number) => String(n ?? 0).padStart(2, '0');
export const shortLabel = (i: Item) => (i.type === 'episode' ? `${i.grandparentTitle} S${pad(i.parentIndex)}E${pad(i.index)}` : i.title);

function describe(items: Item[], r: ResumePoint | null) {
  if (!r) return '';
  const i = items[r.index];
  return `#${r.index + 1} ${shortLabel(i)}${r.offset ? ` (at ${fmtClock(r.offset)})` : ''}`;
}

export type StartChoice = 'resume' | 'last' | 'start';

/** Resume / continue / start buttons for a playlist, plus Cast. */
export function PlayBar({ items, onPlay, onCast }: {
  items: Item[];
  onPlay: (index: number, offset: number) => void;
  onCast: () => void;
}) {
  const resume = useMemo(() => firstUnfinished(items), [items]);
  const last = useMemo(() => afterLastWatched(items), [items]);
  if (!items.length) return null;
  return (
    <div className="play-bar">
      <button
        className="primary"
        disabled={!resume}
        onClick={() => resume && onPlay(resume.index, resume.offset)}
        title={resume ? `First ${resume.why === 'in-progress' ? 'in-progress' : 'unwatched'} item: ${describe(items, resume)}` : 'Everything in this playlist is watched'}
      >
        ▶ Resume {resume ? <span className="pb-sub">{describe(items, resume)}</span> : <span className="pb-sub">all watched</span>}
      </button>
      <button
        className="pb-last"
        disabled={!last}
        onClick={() => last && onPlay(last.index, last.offset)}
        title={last ? (last.why === 'last-in-progress' ? 'Pick up the item you watched most recently' : 'Play the item after the one you watched most recently') : 'Nothing watched yet, or the last one watched is the final item'}
      >
        ⏭ After last watched {last && <span className="pb-sub">{describe(items, last)}</span>}
      </button>
      <button onClick={() => onPlay(0, 0)}>From the start</button>
      <button onClick={onCast} title="Play on a TV or other Plex app">📺 Cast…</button>
    </div>
  );
}

/** Send a playlist (from a chosen item) to a Plex player. */
export function CastDialog({ acctId, playlistId, items, preset, onClose }: {
  acctId: string;
  playlistId?: string;
  items: Item[];
  /** Index chosen from the selection, if any. */
  preset?: number;
  onClose: () => void;
}) {
  const { notify, busy, acct } = useApp();
  const [targets, setTargets] = useState<CastTarget[] | null>(null);
  const [error, setError] = useState('');
  const [target, setTarget] = useState(() => localStorage.getItem(`ppm.cast.${acctId}`) ?? '');
  const resume = useMemo(() => firstUnfinished(items), [items]);
  const last = useMemo(() => afterLastWatched(items), [items]);
  const [choice, setChoice] = useState<StartChoice | 'selected'>(preset !== undefined ? 'selected' : resume ? 'resume' : 'start');

  const load = () => {
    setTargets(null);
    setError('');
    api.castTargets(acctId).then(
      (t) => {
        t.sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
        setTargets(t);
        setTarget((cur) => (t.some((x) => x.id === cur) ? cur : (t.find((x) => x.online)?.id ?? t[0]?.id ?? '')));
      },
      (e) => setError(errMsg(e)),
    );
  };
  useEffect(load, [acctId]); // eslint-disable-line react-hooks/exhaustive-deps

  const start: ResumePoint | null =
    choice === 'selected' && preset !== undefined
      ? { index: preset, offset: items[preset].viewOffset ?? 0, why: 'unwatched' }
      : choice === 'resume'
        ? resume
        : choice === 'last'
          ? last
          : { index: 0, offset: 0, why: 'unwatched' };

  const send = async () => {
    if (!start || !target) return;
    localStorage.setItem(`ppm.cast.${acctId}`, target);
    const t = targets?.find((x) => x.id === target);
    const r = await busy(`Sending to ${t?.name ?? 'device'}…`, () =>
      api.cast(acctId, { target, ratingKey: items[start.index].ratingKey, playlistId, offset: start.offset }),
    );
    if (r) {
      notify(`Playing ${shortLabel(items[start.index])} on ${t?.name ?? 'the device'}${playlistId ? '; it will carry on through the playlist' : ''}`, 'ok');
      onClose();
    }
  };

  return (
    <Modal
      title="Play on a device"
      onClose={onClose}
      footer={
        <>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={!start || !target} onClick={send}>Play there</button>
        </>
      }
    >
      <div className="cast">
        <div className="small muted">
          Devices signed in to Plex as <strong>{acct!.name}</strong>. The Plex app needs to be open on the device.
        </div>
        {error && <div className="banner error">{error}</div>}
        {targets === null && !error && <div className="muted">Looking for devices…</div>}
        {targets && !targets.length && <div className="muted">No Plex players are signed in to this profile.</div>}
        {targets && targets.length > 0 && (
          <div className="cast-list">
            {targets.map((t) => (
              <label key={t.id} className={`cast-target ${target === t.id ? 'on' : ''}`}>
                <input type="radio" name="target" checked={target === t.id} onChange={() => setTarget(t.id)} />
                <span className={`dot ${t.online ? 'online' : ''}`} title={t.online ? 'Online' : 'Not seen right now'} />
                <span className="grow">
                  <strong>{t.name}</strong>
                  <span className="muted small"> · {t.product}{t.online ? '' : ' · offline?'}</span>
                </span>
              </label>
            ))}
            <button className="link" onClick={load}>↻ Look again</button>
          </div>
        )}
        <div className="cast-start">
          <strong className="small">Start at</strong>
          {preset !== undefined && (
            <label><input type="radio" checked={choice === 'selected'} onChange={() => setChoice('selected')} /> Selected: {describe(items, { index: preset, offset: items[preset].viewOffset ?? 0, why: 'unwatched' })}</label>
          )}
          <label className={resume ? '' : 'muted'}><input type="radio" disabled={!resume} checked={choice === 'resume'} onChange={() => setChoice('resume')} /> Resume: {resume ? describe(items, resume) : 'all watched'}</label>
          <label className={last ? '' : 'muted'}><input type="radio" disabled={!last} checked={choice === 'last'} onChange={() => setChoice('last')} /> After last watched: {last ? describe(items, last) : '—'}</label>
          <label><input type="radio" checked={choice === 'start'} onChange={() => setChoice('start')} /> From the start</label>
        </div>
      </div>
    </Modal>
  );
}
