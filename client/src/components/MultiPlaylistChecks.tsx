import { useEffect, useMemo, useRef, useState } from 'react';
import { api, errMsg } from '../api';
import { useApp } from '../ctx';
import type { IndexedPlaylist, Item } from '../types';
import { AddModeSelect, hasGroups, resolveForAdd, useAddMode } from './addMode';
import { entryMatcher, refreshIndexedPlaylist, updatePlaylistIndex, usePlaylistIndex } from './playlistIndex';
import { Modal } from './Modal';
import { cmpText, plural } from '../util';

/** How many of the titles a playlist has: all, some or none. Pure, for testing. */
export function coverage<T extends Pick<Item, 'ratingKey' | 'type'>>(p: Pick<IndexedPlaylist, 'entries'>, items: T[]) {
  const inIt = items.filter((i) => p.entries.some(entryMatcher(i)));
  return { inIt, state: (inIt.length === 0 ? 'none' : inIt.length === items.length ? 'all' : 'some') as 'none' | 'some' | 'all' };
}

function TriBox({ state, disabled, onChange }: { state: 'none' | 'some' | 'all'; disabled: boolean; onChange: () => void }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = state === 'some';
  }, [state]);
  return <input ref={ref} type="checkbox" checked={state === 'all'} disabled={disabled} onChange={onChange} />;
}

/**
 * Side panel when several titles are ticked: playlist checkboxes that act on all of them.
 * Ticked = all of them are in it, dash = some are. Ticking adds the ones missing; unticking
 * takes them all out.
 */
export function MultiPlaylistChecks({ items, onClear, onDone }: {
  items: Item[];
  onClear: () => void;
  onDone?: (acctId: string) => void;
}) {
  const { acct, accounts, notify } = useApp();
  const [acctId, setAcctId] = useState(acct!.id);
  const { index, error, reload } = usePlaylistIndex(acctId);
  const [filter, setFilter] = useState('');
  const [onlyIn, setOnlyIn] = useState(false);
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [mode, setMode] = useAddMode();
  const [naming, setNaming] = useState<string | null>(null);
  const groups = hasGroups(items);
  const addable = items.filter((i) => i.type !== 'collection');

  const rows = useMemo(() => {
    const f = filter.trim().toLowerCase();
    const order = { all: 0, some: 1, none: 2 };
    return (index ?? [])
      .map((p) => ({ p, ...coverage(p, addable) }))
      .filter((r) => r.p.title.toLowerCase().includes(f) && (!onlyIn || r.state !== 'none'))
      .sort((a, b) => order[a.state] - order[b.state] || cmpText(a.p.title, b.p.title));
  }, [index, filter, onlyIn, addable]);

  const busy = (id: string, on: boolean) =>
    setPending((s) => {
      const n = new Set(s);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });

  const toggle = async (p: IndexedPlaylist, state: 'none' | 'some' | 'all', inIt: Item[]) => {
    busy(p.ratingKey, true);
    try {
      if (state === 'all') {
        if (!confirm(`Take all ${addable.length} titles out of “${p.title}”?`)) return;
        const hits = p.entries.filter((e) => addable.some((i) => entryMatcher(i)(e)));
        await api.removeFromPlaylist(acctId, p.ratingKey, hits.map((h) => h.pid));
        updatePlaylistIndex(acctId, (ix) => ix.map((x) => (x.ratingKey === p.ratingKey ? { ...x, entries: x.entries.filter((e) => !hits.includes(e)) } : x)));
        notify(`Took ${plural(addable.length, 'title')} out of “${p.title}”`, 'ok');
      } else {
        const missing = addable.filter((i) => !inIt.includes(i));
        const { keys, skipped } = await resolveForAdd(acctId, missing, mode);
        if (!keys.length) throw new Error('Nothing to add (shows without episodes?).');
        await api.addToPlaylist(acctId, p.ratingKey, keys);
        await refreshIndexedPlaylist(acctId, p.ratingKey);
        const already = inIt.length ? ` (${inIt.length} already there)` : '';
        notify(`Added ${plural(keys.length, 'title')} to “${p.title}”${already}${skipped ? `; ${skipped} had nothing to add` : ''}`, 'ok');
      }
      onDone?.(acctId);
    } catch (e) {
      notify(errMsg(e), 'error');
    } finally {
      busy(p.ratingKey, false);
    }
  };

  const create = async () => {
    const name = naming?.trim();
    if (!name) return;
    setNaming(null);
    try {
      const { keys, itemType } = await resolveForAdd(acctId, addable, mode);
      if (!keys.length) throw new Error('Nothing to add.');
      const p = await api.createPlaylist(acctId, name, keys, itemType);
      await refreshIndexedPlaylist(acctId, p.ratingKey);
      notify(`Created “${name}” with ${plural(keys.length, 'title')}`, 'ok');
      onDone?.(acctId);
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const names = addable.map((i) => i.displayTitle);
  return (
    <div className="membership">
      <div className="member-head multi-head">
        <div className="grow">
          <h2>{plural(addable.length, 'title')} ticked</h2>
          <div className="muted small multi-names" title={names.join('\n')}>
            {names.slice(0, 6).join(' · ')}
            {names.length > 6 ? ` · and ${names.length - 6} more` : ''}
          </div>
          <div className="panel-actions">
            <button className="small-btn" onClick={onClear}>Clear ticks</button>
          </div>
        </div>
      </div>
      <div className="row-tools">
        <select value={acctId} onChange={(e) => setAcctId(e.target.value)} aria-label="Whose playlists">
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>{a.name}'s playlists</option>
          ))}
        </select>
        <button className="icon" onClick={reload} title="Re-scan playlists">↻</button>
        <button className="small-btn" onClick={() => setNaming('')} title="Make a new playlist with all the ticked titles">+ New…</button>
      </div>
      <div className="row-tools">
        <input className="filter" placeholder="Filter playlists…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <label className="small nowrap">
          <input type="checkbox" checked={onlyIn} onChange={(e) => setOnlyIn(e.target.checked)} /> only ones they're in
        </label>
      </div>
      {groups && (
        <div className="row-tools">
          <AddModeSelect mode={mode} onChange={setMode} />
        </div>
      )}
      <div className="small pad-x muted">Ticking a playlist adds every ticked title; a dash means only some are in it.</div>
      {error && <div className="banner error">{error}</div>}
      {!index && !error && <div className="muted pad">Scanning playlists…</div>}
      <div className="side-list">
        {rows.map(({ p, state, inIt }) => (
          <label key={p.ratingKey} className={`side-item ${state !== 'none' ? 'active-soft' : ''}`}>
            <TriBox state={state} disabled={pending.has(p.ratingKey)} onChange={() => toggle(p, state, inIt)} />
            <span className="grow ellipsis" title={p.title}>{p.title}</span>
            {state === 'some' && <span className="tag" title="How many of the ticked titles are in it">{inIt.length} of {addable.length}</span>}
            <span className="muted small">{p.leafCount}</span>
          </label>
        ))}
      </div>
      {naming !== null && (
        <Modal
          title="New playlist"
          onClose={() => setNaming(null)}
          footer={
            <>
              <span className="muted small grow">For {accounts.find((a) => a.id === acctId)?.name} · {plural(addable.length, 'title')}</span>
              <button onClick={() => setNaming(null)}>Cancel</button>
              <button className="primary" disabled={!naming.trim()} onClick={create}>Create</button>
            </>
          }
        >
          <label className="new-name">
            <span>Name</span>
            <input autoFocus className="grow" value={naming} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && naming.trim() && create()} />
          </label>
        </Modal>
      )}
    </div>
  );
}
