import type { ProblemTitle } from '../types';

export type ProblemState = 'optimized' | 'queued' | 'todo';

/** Optimized, waiting in Plex's list (for itself, its season or its show), or neither. */
export function stateOf(t: ProblemTitle, queued: Set<string>): ProblemState {
  if (t.optimized) return 'optimized';
  if (queued.has(t.rk) || (t.seasonKey && queued.has(t.seasonKey)) || (t.showKey && queued.has(t.showKey))) return 'queued';
  return 'todo';
}

export type ProblemRow =
  | { kind: 'movie'; t: ProblemTitle }
  | { kind: 'show'; key: string; show: string; library: string; eps: ProblemTitle[] };

/** Movies one per row, episodes under their show; sorted by title. Pure, for testing. */
export function groupProblems(items: ProblemTitle[]): ProblemRow[] {
  const shows = new Map<string, Extract<ProblemRow, { kind: 'show' }>>();
  const rows: ProblemRow[] = [];
  for (const t of items) {
    if (t.type === 'movie' || !t.showKey) {
      rows.push({ kind: 'movie', t });
      continue;
    }
    let g = shows.get(t.showKey);
    if (!g) {
      g = { kind: 'show', key: t.showKey, show: t.show ?? '', library: t.library, eps: [] };
      shows.set(t.showKey, g);
      rows.push(g);
    }
    g.eps.push(t);
  }
  for (const g of shows.values()) g.eps.sort((a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0));
  const name = (r: ProblemRow) => (r.kind === 'movie' ? r.t.title : r.show).replace(/^(the|a|an)\s+/i, '').toLowerCase();
  return rows.sort((a, b) => name(a).localeCompare(name(b)));
}

/**
 * Rough hours of converting for Plex, and GB of disk for the copies. With hardware decoding off,
 * 4K goes at about real time and the rest about 3.5x; a TV (1080p) copy is about 8 Mbit/s,
 * Mobile (720p) about 4.
 */
export function estimate(items: ProblemTitle[], target: 'tv' | 'mobile' | 'original') {
  let workMs = 0;
  let playMs = 0;
  for (const t of items) {
    const d = t.duration ?? 0;
    playMs += d;
    workMs += t.res === '4k' ? d : d / 3.5;
  }
  const mbps = target === 'mobile' ? 4 : target === 'tv' ? 8 : 0;
  return { hours: workMs / 3_600_000, gb: mbps ? ((playMs / 1000) * mbps) / 8 / 1000 : null };
}
