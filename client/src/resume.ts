/** Where to pick a playlist up again. Pure functions so they can be tested. */

export interface ResumeItem {
  viewCount?: number;
  viewOffset?: number;
  lastViewedAt?: number;
  duration?: number;
}

export interface ResumePoint {
  index: number;
  /** Milliseconds to start at. */
  offset: number;
  why: 'in-progress' | 'unwatched' | 'next-after-last' | 'last-in-progress';
}

/**
 * Treat the last minute (or last 5%) as finished, so credits don't count as "in progress".
 * Never more than the last 10%, so short clips aren't counted as done after a few seconds.
 */
export function isFinished(i: ResumeItem) {
  if (!i.viewOffset) return !!i.viewCount;
  if (!i.duration) return false;
  return i.duration - i.viewOffset < Math.min(Math.max(60_000, i.duration * 0.05), i.duration * 0.1);
}

/** The first item that is in progress or not watched yet, in playlist order. */
export function firstUnfinished(items: ResumeItem[]): ResumePoint | null {
  for (let n = 0; n < items.length; n++) {
    const i = items[n];
    if (i.viewOffset && !isFinished(i)) return { index: n, offset: i.viewOffset, why: 'in-progress' };
    if (!i.viewCount && !i.viewOffset) return { index: n, offset: 0, why: 'unwatched' };
  }
  return null;
}

/**
 * Continue from the item watched most recently: resume it if it's unfinished, otherwise start the
 * item after it. Null when nothing has been watched, or the last one watched is the final item.
 */
export function afterLastWatched(items: ResumeItem[]): ResumePoint | null {
  let last = -1;
  for (let n = 0; n < items.length; n++) {
    const t = items[n].lastViewedAt ?? 0;
    // ">=" so a later duplicate of the same title wins over an earlier one with the same time
    if (t && (last < 0 || t >= (items[last].lastViewedAt ?? 0))) last = n;
  }
  if (last < 0) return null;
  const i = items[last];
  if (i.viewOffset && !isFinished(i)) return { index: last, offset: i.viewOffset, why: 'last-in-progress' };
  return last + 1 < items.length ? { index: last + 1, offset: 0, why: 'next-after-last' } : null;
}
