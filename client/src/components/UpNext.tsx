import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import type { Item } from '../types';
import { entryMatcher, usePlaylistIndex } from './playlistIndex';
import { afterLastWatched, firstUnfinished, isFinished } from '../resume';
import { cmpText, fmtClock } from '../util';

export type UpNextMode = 'after' | 'resume';
export interface UpNextChoice {
  playlistId: string;
  title: string;
  mode: UpNextMode;
  /** Set when carrying on with the show's next episode instead of a playlist (playlistId is then ''). */
  showKey?: string;
}

/** Remembers that episodes played on their own should carry on with the next episode. */
const SHOW_PREF = 'ppm.upnext.nextEpisode';

/** The run of episodes an episode belongs to: the regular seasons, or the specials if it's a special. */
export function showRun<T extends Pick<Item, 'parentIndex'>>(leaves: T[], current: Pick<Item, 'parentIndex'>) {
  const special = (e: Pick<Item, 'parentIndex'>) => Number(e.parentIndex ?? 1) < 1;
  return leaves.filter((e) => special(e) === special(current));
}

/** Where a show picks up: after the episode watched last, else the first unfinished one, else the start. */
export function showStart(eps: Item[]) {
  if (!eps.length) return null;
  return afterLastWatched(eps) ?? firstUnfinished(eps) ?? { index: 0, offset: 0 };
}

/** Choice for "the next episode of this show". */
export const showChoice = (item: Item): UpNextChoice => ({ playlistId: '', title: item.grandparentTitle ?? 'the show', mode: 'after', showKey: item.grandparentKey });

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
  const isEp = item.type === 'episode' && !!item.grandparentKey;

  // For an episode: the episode after it, and carry on with the show if that was the last choice.
  const [nextEp, setNextEp] = useState<Item | null | undefined>(undefined);
  useEffect(() => {
    setNextEp(undefined);
    if (!isEp) return;
    let live = true;
    api.leaves(acctId, item.grandparentKey!).then(
      (all) => {
        if (!live) return;
        const { items: run, target } = pickNext(showRun(all, item), item, 'after', true);
        const n = target ? run[target.index] : null;
        setNextEp(n);
        if (n && !choice && localStorage.getItem(SHOW_PREF) === '1') onChoice(showChoice(item));
      },
      () => live && setNextEp(null),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acctId, item.ratingKey, isEp]);
  const pick = (c: UpNextChoice | null) => {
    if (isEp) {
      if (c?.showKey) localStorage.setItem(SHOW_PREF, '1');
      else localStorage.removeItem(SHOW_PREF);
    }
    onChoice(c);
  };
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
    if (!choice || choice.showKey) return;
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
        <span className="muted small">When this ends, carry on with {isEp ? 'the show or ' : ''}a playlist it's in.</span>
      </div>
      {lists === null ? (
        <div className="muted small">{loading ? 'Finding the playlists it’s in…' : 'Playlists not loaded.'}</div>
      ) : (
        <>
          <label className={`upnext-opt ${!choice ? 'on' : ''}`}>
            <input type="radio" checked={!choice} onChange={() => pick(null)} /> <span className="grow">Stop when it ends</span>
          </label>
          {isEp && (
            <label className={`upnext-opt ${choice?.showKey ? 'on' : ''} ${nextEp === null ? 'off' : ''}`} title={nextEp ? `${short(nextEp)} – ${nextEp.title}` : undefined}>
              <input type="radio" checked={!!choice?.showKey} disabled={!nextEp} onChange={() => pick(showChoice(item))} />
              <span className="grow ellipsis">
                Next episode{nextEp ? <>: <strong>{short(nextEp).replace(`${item.grandparentTitle} `, '')}</strong> {nextEp.title}</> : nextEp === null ? ': none (this is the last one)' : '…'}
              </span>
            </label>
          )}
          {!lists.length && <div className="muted small">{isEp ? 'This episode' : 'This title'} isn't in any of your playlists.</div>}
          {lists.map((p) => (
            <label key={p.id} className={`upnext-opt ${choice && !choice.showKey && choice.playlistId === p.id ? 'on' : ''}`}>
              <input type="radio" checked={!!choice && !choice.showKey && choice.playlistId === p.id} onChange={() => pick({ playlistId: p.id, title: p.title, mode: choice?.showKey ? 'after' : mode })} />
              <span className="grow ellipsis" title={p.title}>{p.title}</span>
              <span className="muted small nowrap">#{p.pos + 1} of {p.size}</span>
            </label>
          ))}
          {choice && !choice.showKey && (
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
