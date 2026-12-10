import { useEffect, useMemo, useState } from 'react';
import type { Item } from '../types';
import { isFinished } from '../resume';
import { fmtClock, fmtDuration, plural } from '../util';
import { showRun, showStart } from './UpNext';

const pad = (n?: number) => String(n ?? 0).padStart(2, '0');
export const epCode = (e: Pick<Item, 'parentIndex' | 'index'>) => `S${pad(e.parentIndex)}E${pad(e.index)}`;

/** Where a show or season picks up, and what to queue for it. Null when it has no episodes. */
export function continuePoint(eps: Item[]) {
  // Regular seasons first; a season of specials (or a show with only specials) uses what it has.
  const regular = eps.filter((e) => Number(e.parentIndex ?? 1) >= 1);
  const run = regular.length ? regular : eps;
  const start = showStart(run);
  if (!start) return null;
  const ep = run[start.index];
  const code = epCode(ep);
  const label = start.offset
    ? `Resume ${code}`
    : run.every((e) => isFinished(e))
      ? `Play from ${code}` // all watched: start over
      : run.some((e) => e.viewCount || e.viewOffset)
        ? `Continue ${code}`
        : `Play ${code}`;
  return { run, ...start, ep, label };
}

/**
 * The seasons and episodes of a show (or the episodes of one season), grouped by season.
 * Click an episode to open it; ▶ plays it and carries on through the show.
 */
export function EpisodeList({ eps, error, start, onOpen, onPlay }: {
  eps: Item[] | null;
  error?: string;
  /** The episode the show would continue from; its season starts open and the row is marked. */
  start?: Item | null;
  onOpen: (ep: Item) => void;
  onPlay: (queue: Item[], index: number, offset: number) => void;
}) {
  const seasons = useMemo(() => {
    const m = new Map<number, { index: number; title: string; eps: Item[] }>();
    for (const e of eps ?? []) {
      const n = Number(e.parentIndex ?? 0);
      if (!m.has(n)) m.set(n, { index: n, title: n < 1 ? 'Specials' : e.parentTitle || `Season ${n}`, eps: [] });
      m.get(n)!.eps.push(e);
    }
    // Specials last, like Plex.
    return [...m.values()].sort((a, b) => (a.index < 1 ? 1e6 : a.index) - (b.index < 1 ? 1e6 : b.index));
  }, [eps]);

  const [open, setOpen] = useState<Set<number>>(new Set());
  useEffect(() => {
    if (!eps) return;
    // Open the season it would continue in (or the only one).
    const n = seasons.length === 1 ? seasons[0].index : Number(start?.parentIndex ?? seasons[0]?.index ?? 1);
    setOpen(new Set([n]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eps === null, seasons.length]);

  if (error) return <div className="banner error">{error}</div>;
  if (!eps) return <div className="muted pad">Loading episodes…</div>;
  if (!eps.length) return <div className="muted pad">No episodes yet.</div>;

  const play = (e: Item) => {
    const run = showRun(eps, e);
    const i = run.findIndex((x) => x.ratingKey === e.ratingKey);
    onPlay(run, i, e.viewOffset && !isFinished(e) ? e.viewOffset : 0);
  };
  const toggle = (n: number) =>
    setOpen((s) => {
      const t = new Set(s);
      if (t.has(n)) t.delete(n);
      else t.add(n);
      return t;
    });

  return (
    <div className="side-list ep-list">
      {seasons.map((s) => {
        const watched = s.eps.filter((e) => isFinished(e)).length;
        const isOpen = open.has(s.index);
        return (
          <div key={s.index}>
            {seasons.length > 1 && (
              <button className="ep-season" onClick={() => toggle(s.index)} aria-expanded={isOpen}>
                <span className="ep-caret">{isOpen ? '▾' : '▸'}</span>
                <strong className="grow">{s.title}</strong>
                <span className="muted small">
                  {plural(s.eps.length, 'episode')}
                  {watched === s.eps.length ? ' · ✓ watched' : watched ? ` · ${watched} watched` : ''}
                </span>
              </button>
            )}
            {isOpen &&
              s.eps.map((e) => {
                const done = isFinished(e);
                const here = start?.ratingKey === e.ratingKey;
                return (
                  <div key={e.ratingKey} className={`ep-row ${here ? 'active-soft' : ''} ${done ? 'ep-done' : ''}`}>
                    <button className="icon ep-play" onClick={() => play(e)} title={e.viewOffset && !done ? `Resume at ${fmtClock(e.viewOffset)}` : 'Play, then carry on through the show'}>▶</button>
                    <button className="link ep-open grow" onClick={() => onOpen(e)} title="Open this episode">
                      <span className="muted small ep-num">{s.index < 1 ? epCode(e) : `E${pad(e.index)}`}</span>
                      <span className="ellipsis">{e.title}</span>
                    </button>
                    <span className="muted small nowrap">
                      {done ? '✓' : e.viewOffset ? `at ${fmtClock(e.viewOffset)}` : e.duration ? fmtDuration(e.duration) : ''}
                    </span>
                  </div>
                );
              })}
          </div>
        );
      })}
    </div>
  );
}
