import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import type { Item } from '../types';
import { entryMatcher, usePlaylistIndex } from './playlistIndex';
import { firstUnfinished, isFinished } from '../resume';
import { cmpText, fmtClock } from '../util';

export type UpNextMode = 'after' | 'resume';
export interface UpNextChoice {
  playlistId: string;
  title: string;
  mode: UpNextMode;
}

const pad = (n?: number) => String(n ?? 0).padStart(2, '0');
const short = (i: Item) => (i.type === 'episode' ? `${i.grandparentTitle} S${pad(i.parentIndex)}E${pad(i.index)}` : i.title);

/**
 * Where to go when a title played on its own finishes: the next item in a playlist that contains it,
 * or that playlist's resume point. Pure helper so the player and the preview agree.
 */
export function pickNext(items: Item[], current: Item, mode: UpNextMode, finished: boolean) {
  const marked = items.map((x) => (x.ratingKey === current.ratingKey && finished ? { ...x, viewCount: (x.viewCount ?? 0) + 1, viewOffset: undefined } : x));
  if (mode === 'after') {
    const pos = marked.findIndex((x) => x.ratingKey === current.ratingKey);
    const n = pos + 1;
    if (n <= 0 || n >= marked.length) return { items: marked, target: null };
    const q = marked[n];
    return { items: marked, target: { index: n, offset: q.viewOffset && !isFinished(q) ? q.viewOffset : 0 } };
  }
  const r = firstUnfinished(marked);
  return { items: marked, target: r ? { index: r.index, offset: r.offset } : null };
}

/** Side panel for a single title: the playlists it's in, and which one to carry on with. */
export function UpNext({ acctId, item, choice, onChoice }: {
  acctId: string;
  item: Item;
  choice: UpNextChoice | null;
  onChoice: (c: UpNextChoice | null) => void;
}) {
  const { index, loading } = usePlaylistIndex(acctId);
  const lists = useMemo(() => {
    if (!index) return null;
    const match = entryMatcher(item);
    return index
      .map((p) => {
        const pos = p.entries.findIndex(match);
        return pos >= 0 ? { id: p.ratingKey, title: p.title, size: p.entries.length, pos } : null;
      })
      .filter((x): x is NonNullable<typeof x> => !!x)
      .sort((a, b) => cmpText(a.title, b.title));
  }, [index, item]);

  // Preview of what would play next.
  const [preview, setPreview] = useState('');
  useEffect(() => {
    setPreview('');
    if (!choice) return;
    let live = true;
    api.playlist(acctId, choice.playlistId).then(
      ({ items }) => {
        if (!live) return;
        const { items: marked, target } = pickNext(items, item, choice.mode, true);
        setPreview(target ? `#${target.index + 1} ${short(marked[target.index])}${target.offset ? ` (at ${fmtClock(target.offset)})` : ''}` : 'nothing left: the player will stop');
      },
      () => live && setPreview(''),
    );
    return () => {
      live = false;
    };
  }, [acctId, choice, item]);

  const mode = choice?.mode ?? 'after';
  return (
    <div className="upnext">
      <div className="upnext-head">
        <strong>Up next</strong>
        <span className="muted small">When this ends, carry on with a playlist it's in.</span>
      </div>
      {lists === null ? (
        <div className="muted small">{loading ? 'Finding the playlists it’s in…' : 'Playlists not loaded.'}</div>
      ) : (
        <>
          <label className={`upnext-opt ${!choice ? 'on' : ''}`}>
            <input type="radio" checked={!choice} onChange={() => onChoice(null)} /> <span className="grow">Stop when it ends</span>
          </label>
          {!lists.length && <div className="muted small">This title isn't in any of {/* the profile's */}your playlists.</div>}
          {lists.map((p) => (
            <label key={p.id} className={`upnext-opt ${choice?.playlistId === p.id ? 'on' : ''}`}>
              <input type="radio" checked={choice?.playlistId === p.id} onChange={() => onChoice({ playlistId: p.id, title: p.title, mode })} />
              <span className="grow ellipsis" title={p.title}>{p.title}</span>
              <span className="muted small nowrap">#{p.pos + 1} of {p.size}</span>
            </label>
          ))}
          {choice && (
            <div className="upnext-mode">
              <label>
                <input type="radio" checked={mode === 'after'} onChange={() => onChoice({ ...choice, mode: 'after' })} /> Play the item after this one
              </label>
              <label>
                <input type="radio" checked={mode === 'resume'} onChange={() => onChoice({ ...choice, mode: 'resume' })} /> Resume the playlist (first unwatched)
              </label>
              <div className="small">Next: <strong>{preview || '…'}</strong></div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
