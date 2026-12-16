import { useEffect, useMemo, useRef, useState } from 'react';
import { api, errMsg } from '../api';
import { useApp } from '../ctx';
import type { ProblemScan, ProblemTitle } from '../types';
import { estimate, groupProblems, stateOf, type ProblemRow, type ProblemState } from '../components/problemGroups';
import { usePlaylistIndex } from '../components/playlistIndex';
import { cmpText, fmtDuration, plural } from '../util';

type Target = 'tv' | 'mobile' | 'original';
const TARGET_LABEL: Record<Target, string> = { tv: 'TV (1080p)', mobile: 'Mobile (720p)', original: 'Original quality' };
const STATE_LABEL: Record<ProblemState, string> = { optimized: 'optimized', queued: 'waiting in Plex', todo: '' };
const epCode = (t: ProblemTitle) => `S${String(t.season ?? 0).padStart(2, '0')}E${String(t.episode ?? 0).padStart(2, '0')}`;

/** HEVC files that are 10-bit or 4K, which the Plex PC can only just convert as you watch. */
export function ProblemsPage() {
  const { acct, notify, busy } = useApp();
  const acctId = acct!.id;
  const [scan, setScan] = useState<ProblemScan | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [lib, setLib] = useState('all');
  const [playlist, setPlaylist] = useState('');
  const [hideDone, setHideDone] = useState(true);
  const [hideWatched, setHideWatched] = useState(false);
  const [only4k, setOnly4k] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState<Target>(() => (localStorage.getItem('ppm.optimize.target') as Target) || 'tv');
  const { index } = usePlaylistIndex(acctId);
  const timer = useRef<number | undefined>(undefined);

  const load = async () => {
    try {
      const s = await api.problemFiles(acctId);
      setScan(s);
      setError('');
      window.clearTimeout(timer.current);
      if (s.scanning) timer.current = window.setTimeout(load, 3000);
    } catch (e) {
      setError(errMsg(e));
    }
  };
  useEffect(() => {
    load();
    return () => window.clearTimeout(timer.current);
  }, [acctId]);
  useEffect(() => localStorage.setItem('ppm.optimize.target', target), [target]);

  const queued = useMemo(() => new Set(scan?.queued ?? []), [scan]);
  const inPlaylist = useMemo(() => {
    if (!playlist || !index) return null;
    return new Set(index.find((p) => p.ratingKey === playlist)?.entries.map((e) => e.rk) ?? []);
  }, [playlist, index]);

  const shown = useMemo(() => {
    const f = q.trim().toLowerCase();
    return (scan?.items ?? []).filter((t) =>
      (lib === 'all' || t.sectionId === lib) &&
      (!f || t.title.toLowerCase().includes(f) || (t.show ?? '').toLowerCase().includes(f)) &&
      (!inPlaylist || inPlaylist.has(t.rk)) &&
      (!hideDone || stateOf(t, queued) === 'todo') &&
      (!hideWatched || !t.watched) &&
      (!only4k || t.res === '4k'));
  }, [scan, q, lib, inPlaylist, hideDone, hideWatched, only4k, queued]);
  const rows = useMemo(() => groupProblems(shown), [shown]);

  const all = scan?.items ?? [];
  const counts = useMemo(() => ({
    tenBit: all.filter((t) => t.tenBit).length,
    fourK: all.filter((t) => t.res === '4k').length,
    optimized: all.filter((t) => t.optimized).length,
    queued: all.filter((t) => stateOf(t, queued) === 'queued').length,
  }), [all, queued]);

  const tickedItems = all.filter((t) => ticked.has(t.rk));
  const est = estimate(tickedItems, target);
  const toggle = (rks: string[], on: boolean) =>
    setTicked((s) => {
      const n = new Set(s);
      for (const k of rks) on ? n.add(k) : n.delete(k);
      return n;
    });

  const rescan = async () => {
    try {
      await api.rescanProblemFiles(acctId);
      load();
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const optimize = async () => {
    const rks = tickedItems.filter((t) => stateOf(t, queued) === 'todo').map((t) => t.rk);
    if (!rks.length) return notify('Those are already optimized or waiting.', 'error');
    const msg = `Ask Plex to optimize ${plural(rks.length, 'title')} for ${TARGET_LABEL[target]}?\n\n` +
      `Plex works through them one at a time in the background: roughly ${est.hours < 1 ? 'under an hour' : `${Math.round(est.hours)} hours`} of converting` +
      (est.gb ? `, and about ${est.gb < 10 ? est.gb.toFixed(1) : Math.round(est.gb)} GB of disk for the copies.` : '.') +
      `\nPlayback can be slower while it's converting.`;
    if (!confirm(msg)) return;
    let done = 0;
    const failed: string[] = [];
    const ok = await busy(`Asking Plex to optimize ${plural(rks.length, "title")}…`, async () => {
      for (let i = 0; i < rks.length; i += 25) {
        const r = await api.optimizeMany(acctId, rks.slice(i, i + 25), target);
        done += r.requested;
        failed.push(...r.failed);
      }
      return true;
    });
    if (ok) notify(`Plex will optimize ${plural(done, 'title')}.${failed.length ? ` ${failed.length} couldn't be asked: ${failed[0]}` : ''}`, failed.length ? 'error' : 'ok');
    setTicked(new Set());
    load();
  };

  const playlists = useMemo(() => (index ?? []).filter((p) => p.entries.length).sort((a, b) => cmpText(a.title, b.title)), [index]);

  return (
    <div className="page narrow problems">
      <h1>Problem files</h1>
      <p className="muted">
        HEVC files that are 10-bit or 4K. With hardware decoding off, your Plex PC converts these while you watch, and for 4K only
        just keeps up, so they can be slow to start or stutter. Optimize has Plex make an easy-to-play copy ahead of time, kept next
        to the original.
      </p>
      {error && <div className="banner error">{error}</div>}
      {scan?.error && <div className="banner error">The last scan failed: {scan.error}</div>}
      <div className="pf-summary">
        {scan && scan.scannedAt > 0 && (
          <>
            <span><strong>{all.length}</strong> titles</span>
            <span>{counts.tenBit} 10-bit</span>
            <span>{counts.fourK} 4K</span>
            <span>{counts.optimized} optimized</span>
            <span>{counts.queued} waiting in Plex</span>
            <span className="muted small">Scanned {new Date(scan.scannedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
          </>
        )}
        <span className="spacer" />
        {scan?.scanning ? <span className="muted">Scanning {scan.progress}…</span> : <button onClick={rescan}>Rescan</button>}
      </div>
      {scan && !scan.scannedAt && scan.scanning && <div className="muted pad">Looking through your libraries for the first time. This takes about a minute.</div>}

      <div className="row-tools pf-filters">
        <input className="filter" placeholder="Filter by title or show…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={lib} onChange={(e) => setLib(e.target.value)} aria-label="Library">
          <option value="all">All libraries</option>
          {scan?.libraries.filter((l) => all.some((t) => t.sectionId === l.id)).map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
        </select>
        <select value={playlist} onChange={(e) => setPlaylist(e.target.value)} aria-label="Only titles in a playlist">
          <option value="">In any playlist or none</option>
          {playlists.map((p) => <option key={p.ratingKey} value={p.ratingKey}>In “{p.title}”</option>)}
        </select>
      </div>
      <div className="row-tools pf-filters">
        <label className="small"><input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> Hide optimized and waiting</label>
        <label className="small"><input type="checkbox" checked={hideWatched} onChange={(e) => setHideWatched(e.target.checked)} /> Hide watched</label>
        <label className="small"><input type="checkbox" checked={only4k} onChange={(e) => setOnly4k(e.target.checked)} /> 4K only</label>
        <span className="spacer" />
        <button className="link" onClick={() => toggle(shown.map((t) => t.rk), true)} disabled={!shown.length}>Tick all {shown.length}</button>
      </div>

      <div className="pf-list">
        {rows.map((r) => <Row key={r.kind === 'movie' ? r.t.rk : r.key} r={r} queued={queued} ticked={ticked} toggle={toggle} open={open} setOpen={setOpen} />)}
        {scan && scan.scannedAt > 0 && !rows.length && <div className="muted pad">{all.length ? 'Nothing left to do with these filters.' : 'No problem files found.'}</div>}
      </div>

      {ticked.size > 0 && (
        <div className="pf-action">
          <span><strong>{plural(ticked.size, 'title')}</strong> ticked · {fmtDuration(tickedItems.reduce((n, t) => n + (t.duration ?? 0), 0))}</span>
          <select value={target} onChange={(e) => setTarget(e.target.value as Target)} aria-label="Optimize for">
            {(Object.keys(TARGET_LABEL) as Target[]).map((k) => <option key={k} value={k}>{TARGET_LABEL[k]}</option>)}
          </select>
          <span className="muted small">≈ {est.hours < 1 ? '<1' : Math.round(est.hours)} h of converting{est.gb ? ` · ${est.gb < 10 ? est.gb.toFixed(1) : Math.round(est.gb)} GB` : ''}</span>
          <span className="spacer" />
          <button className="link" onClick={() => setTicked(new Set())}>clear</button>
          <button className="primary" onClick={optimize}>Optimize</button>
        </div>
      )}
    </div>
  );
}

function Tags({ t }: { t: ProblemTitle }) {
  return (
    <>
      {t.res === '4k' && <span className="tag warn">4K</span>}
      {t.tenBit && <span className="tag">10-bit</span>}
    </>
  );
}

function Row({ r, queued, ticked, toggle, open, setOpen }: {
  r: ProblemRow;
  queued: Set<string>;
  ticked: Set<string>;
  toggle: (rks: string[], on: boolean) => void;
  open: Set<string>;
  setOpen: (fn: (s: Set<string>) => Set<string>) => void;
}) {
  if (r.kind === 'movie') {
    const t = r.t;
    const st = stateOf(t, queued);
    return (
      <label className={`pf-row ${ticked.has(t.rk) ? 'on' : ''}`}>
        <input type="checkbox" checked={ticked.has(t.rk)} onChange={(e) => toggle([t.rk], e.target.checked)} />
        <span className="grow ellipsis">{t.title} {t.year ? <span className="muted">({t.year})</span> : null}</span>
        <Tags t={t} />
        {t.watched && <span className="muted small">watched</span>}
        {st !== 'todo' && <span className="tag ok">{STATE_LABEL[st]}</span>}
        <span className="muted small pf-len">{fmtDuration(t.duration)}</span>
        <span className="muted small pf-lib">{t.library}</span>
      </label>
    );
  }
  const keys = r.eps.map((t) => t.rk);
  const n = keys.filter((k) => ticked.has(k)).length;
  const isOpen = open.has(r.key);
  const fourK = r.eps.some((t) => t.res === '4k');
  const tenBit = r.eps.some((t) => t.tenBit);
  const done = r.eps.filter((t) => stateOf(t, queued) !== 'todo').length;
  return (
    <div className="pf-show">
      <div className={`pf-row ${n ? 'on' : ''}`}>
        <TriCheck all={n === keys.length} some={n > 0 && n < keys.length} onChange={(on) => toggle(keys, on)} />
        <button className="icon pf-twist" onClick={() => setOpen((s) => { const x = new Set(s); isOpen ? x.delete(r.key) : x.add(r.key); return x; })} aria-label={isOpen ? 'Hide episodes' : 'Show episodes'}>{isOpen ? '▾' : '▸'}</button>
        <span className="grow ellipsis" onClick={() => setOpen((s) => { const x = new Set(s); isOpen ? x.delete(r.key) : x.add(r.key); return x; })}>
          <strong>{r.show}</strong> <span className="muted small">· {plural(r.eps.length, 'episode')}{done ? `, ${done} optimized or waiting` : ''}</span>
        </span>
        {fourK && <span className="tag warn">4K</span>}
        {tenBit && <span className="tag">10-bit</span>}
        <span className="muted small pf-len">{fmtDuration(r.eps.reduce((s, t) => s + (t.duration ?? 0), 0))}</span>
        <span className="muted small pf-lib">{r.library}</span>
      </div>
      {isOpen && r.eps.map((t) => {
        const st = stateOf(t, queued);
        return (
          <label key={t.rk} className={`pf-row pf-ep ${ticked.has(t.rk) ? 'on' : ''}`}>
            <input type="checkbox" checked={ticked.has(t.rk)} onChange={(e) => toggle([t.rk], e.target.checked)} />
            <span className="grow ellipsis"><span className="muted">{epCode(t)}</span> {t.title}</span>
            <Tags t={t} />
            {t.watched && <span className="muted small">watched</span>}
            {st !== 'todo' && <span className="tag ok">{STATE_LABEL[st]}</span>}
            <span className="muted small pf-len">{fmtDuration(t.duration)}</span>
          </label>
        );
      })}
    </div>
  );
}

function TriCheck({ all, some, onChange }: { all: boolean; some: boolean; onChange: (on: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some;
  }, [some]);
  return <input ref={ref} type="checkbox" checked={all} onChange={() => onChange(!all)} />;
}
