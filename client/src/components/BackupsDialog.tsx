import { useEffect, useMemo, useState } from 'react';
import { api, errMsg } from '../api';
import { useApp } from '../ctx';
import type { BackupHistory, BackupInfo, BackupPlaylist, BackupSnapshot, BackupSource, Item } from '../types';
import { Modal } from './Modal';
import { diffCopy, diffLabel } from './backupDiff';
import { invalidatePlaylistIndex, usePlaylistIndex } from './playlistIndex';
import { cmpText, plural } from '../util';

const when = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const dayName = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

type Sel =
  | { kind: 'day'; date: string }
  | { kind: 'copy'; source: BackupSource; playlist: BackupPlaylist; label: string; back?: Sel };

/**
 * Saved copies of an account's playlists: one a day, and one of each playlist deleted here.
 * With `focus`, the copies of one playlist; otherwise, every day's copy and the deleted ones.
 */
export function BackupsDialog({ acctId, focus, onClose, onRestored }: {
  acctId: string;
  focus?: { ratingKey: string; title: string };
  onClose: () => void;
  onRestored: (ratingKey: string) => void;
}) {
  const { accounts, notify } = useApp();
  const name = accounts.find((a) => a.id === acctId)?.name ?? '';
  const [info, setInfo] = useState<BackupInfo | null>(null);
  const [history, setHistory] = useState<BackupHistory | null>(null);
  const [error, setError] = useState('');
  const [pick, setPick] = useState<Sel | null>(null);
  const [backingUp, setBackingUp] = useState(false);
  const { index } = usePlaylistIndex(acctId);

  const load = async () => {
    try {
      setInfo(await api.backups(acctId));
      if (focus) setHistory(await api.backupHistory(acctId, focus.ratingKey, focus.title));
    } catch (e) {
      setError(errMsg(e));
    }
  };
  useEffect(() => {
    load();
  }, [acctId, focus?.ratingKey]);

  const backupNow = async () => {
    setBackingUp(true);
    try {
      const r = await api.backupNow(acctId);
      notify(`Saved a copy of ${plural(r.playlists, 'playlist')}`, 'ok');
      await load();
    } catch (e) {
      notify(errMsg(e), 'error');
    } finally {
      setBackingUp(false);
    }
  };

  /** Current ratingKeys of a playlist, if it still exists. */
  const nowKeys = (rk: string) => index?.find((p) => p.ratingKey === rk)?.entries.map((e) => e.rk);
  const badge = (pl: BackupPlaylist) => {
    if (pl.smart) return 'smart';
    if (!index) return '';
    const now = nowKeys(pl.ratingKey);
    return now ? diffLabel(diffCopy(pl.entries.map((e) => e.rk), now)) : 'deleted since';
  };

  const left = focus ? (
    <div className="side-list bk-list">
      {history?.versions.map((v) => {
        const p: Sel = { kind: 'copy', source: { date: v.date, ratingKey: v.playlist.ratingKey }, playlist: v.playlist, label: `Copy from ${dayName(v.date)}` };
        const on = pick?.kind === 'copy' && 'date' in pick.source && pick.source.date === v.date;
        return (
          <div key={v.date} className={`side-item ${on ? 'active' : ''}`} onClick={() => setPick(p)}>
            <span className="grow">{dayName(v.date)}</span>
            <span className="muted small">{plural(v.playlist.entries.length, 'title')}</span>
            <span className="tag">{badge(v.playlist)}</span>
          </div>
        );
      })}
      {history?.deleted.map((d) => (
        <div key={d.id} className={`side-item ${pick?.kind === 'copy' && 'deletedId' in pick.source && pick.source.deletedId === d.id ? 'active' : ''}`}
          onClick={() => setPick({ kind: 'copy', source: { deletedId: d.id }, playlist: d.playlist, label: `Saved ${when(d.deletedAt)}` })}>
          <span className="grow">{when(d.deletedAt)}</span>
          <span className="tag">{d.playlist.title.endsWith('(before restore)') ? 'before a restore' : 'when deleted'}</span>
        </div>
      ))}
      {history && !history.versions.length && !history.deleted.length && <div className="muted pad">No copies of this playlist yet.</div>}
    </div>
  ) : (
    <div className="side-list bk-list">
      <h4 className="pad-x">Daily copies</h4>
      {info?.days.map((d) => (
        <div key={d.date} className={`side-item ${pick?.kind === 'day' && pick.date === d.date ? 'active' : ''}`} onClick={() => setPick({ kind: 'day', date: d.date })}>
          <span className="grow">{dayName(d.date)}</span>
          <span className="muted small">{d.broken ? 'damaged' : plural(d.playlists, 'playlist')}</span>
        </div>
      ))}
      {info && !info.days.length && <div className="muted pad small">None yet. The first is made within a couple of minutes of the app starting, or use Back up now.</div>}
      <h4 className="pad-x">Deleted or replaced here</h4>
      {info?.deleted.map((d) => (
        <div key={d.id} className={`side-item ${pick?.kind === 'copy' && 'deletedId' in pick.source && pick.source.deletedId === d.id ? 'active' : ''}`}
          onClick={async () => {
            try {
              const s = await api.backupDeleted(acctId, d.id);
              setPick({ kind: 'copy', source: { deletedId: d.id }, playlist: s.playlist, label: `Saved ${when(d.deletedAt)}` });
            } catch (e) {
              notify(errMsg(e), 'error');
            }
          }}>
          <span className="grow ellipsis" title={d.title}>{d.title}</span>
          <span className="muted small">{new Date(d.deletedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
        </div>
      ))}
      {info && !info.deleted.length && <div className="muted pad small">Nothing deleted here yet.</div>}
    </div>
  );

  return (
    <Modal
      wide
      title={focus ? `History of “${focus.title}”` : `Playlist backups · ${name}`}
      onClose={onClose}
      footer={
        <>
          <span className="muted small grow">
            {info?.lastError ? <span className="err">Last backup failed: {info.lastError}. </span> : null}
            A copy of every playlist is saved once a day and kept {info?.keepDays ?? 30} days; deleted ones {info?.keepDeletedDays ?? 90} days.
          </span>
          <button onClick={backupNow} disabled={backingUp}>{backingUp ? 'Saving…' : 'Back up now'}</button>
          <button onClick={onClose}>Close</button>
        </>
      }
    >
      {error && <div className="banner error">{error}</div>}
      <div className="bk-split">
        {left}
        <div className="bk-main">
          {!pick && <div className="muted pad">{focus ? 'Pick a copy on the left to compare it with the playlist now.' : 'Pick a day, or a deleted playlist.'}</div>}
          {pick?.kind === 'day' && <DayView acctId={acctId} date={pick.date} badge={badge} onOpen={(pl) => setPick({ kind: 'copy', source: { date: pick.date, ratingKey: pl.ratingKey }, playlist: pl, label: `Copy from ${dayName(pick.date)}`, back: pick })} />}
          {pick?.kind === 'copy' && (
            <CopyView
              key={JSON.stringify(pick.source)}
              acctId={acctId}
              pick={pick}
              exists={!!index?.some((p) => p.ratingKey === pick.playlist.ratingKey)}
              onBack={pick.back ? () => setPick(pick.back!) : undefined}
              onRestored={(rk) => {
                invalidatePlaylistIndex(acctId);
                load();
                onRestored(rk);
              }}
            />
          )}
        </div>
      </div>
    </Modal>
  );
}

function DayView({ acctId, date, badge, onOpen }: { acctId: string; date: string; badge: (pl: BackupPlaylist) => string; onOpen: (pl: BackupPlaylist) => void }) {
  const [snap, setSnap] = useState<BackupSnapshot | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [changedOnly, setChangedOnly] = useState(true);
  useEffect(() => {
    setSnap(null);
    api.backupDay(acctId, date).then(setSnap, (e) => setError(errMsg(e)));
  }, [acctId, date]);
  const rows = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return (snap?.playlists ?? [])
      .map((pl) => ({ pl, b: badge(pl) }))
      .filter(({ pl, b }) => pl.title.toLowerCase().includes(f) && (!changedOnly || (b !== 'same as now' && b !== 'smart')))
      .sort((x, y) => cmpText(x.pl.title, y.pl.title));
  }, [snap, filter, changedOnly, badge]);
  if (error) return <div className="banner error">{error}</div>;
  if (!snap) return <div className="muted pad">Loading…</div>;
  return (
    <>
      <div className="muted small pad-x">Saved {when(snap.takenAt)} · {plural(snap.playlists.length, 'playlist')}</div>
      <div className="row-tools">
        <input className="filter" placeholder="Filter playlists…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <label className="small nowrap">
          <input type="checkbox" checked={changedOnly} onChange={(e) => setChangedOnly(e.target.checked)} /> only ones that changed
        </label>
      </div>
      <div className="side-list">
        {rows.map(({ pl, b }) => (
          <div key={pl.ratingKey} className="side-item" onClick={() => onOpen(pl)}>
            <span className="grow ellipsis" title={pl.title}>{pl.title}</span>
            <span className="muted small">{pl.smart ? '' : pl.entries.length}</span>
            <span className={`tag ${b === 'deleted since' ? 'warn' : ''}`}>{b}</span>
          </div>
        ))}
        {!rows.length && <div className="muted pad">{changedOnly ? 'No playlist has changed since this copy.' : 'No playlists match.'}</div>}
      </div>
    </>
  );
}

function CopyView({ acctId, pick, exists, onBack, onRestored }: {
  acctId: string;
  pick: Extract<Sel, { kind: 'copy' }>;
  exists: boolean;
  onBack?: () => void;
  onRestored: (ratingKey: string) => void;
}) {
  const { notify, busy } = useApp();
  const pl = pick.playlist;
  const [now, setNow] = useState<Item[] | null>(null);
  const [title, setTitle] = useState(pl.title.replace(/ \(before restore\)$/, '') + (exists ? ' (restored)' : ''));
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    if (exists) api.playlist(acctId, pl.ratingKey).then((r) => setNow(r.items), () => setNow(null));
  }, [acctId, pl.ratingKey, exists]);
  const d = now ? diffCopy(pl.entries.map((e) => e.rk), now.map((i) => i.ratingKey)) : null;

  const restore = async (into: 'replace' | 'new') => {
    if (into === 'replace' && !confirm(`Make “${now ? pl.title : title}” match this copy?\n\n${d ? `${d.back.length} titles come back, ${d.extra.length} are taken out.` : ''}\nIt's saved as it is now first, so you can undo this from Backups.`)) return;
    const r = await busy('Restoring…', () => api.restoreBackup(acctId, pick.source, into, into === 'replace' ? { targetId: pl.ratingKey } : { title: title.trim() }));
    if (!r) return;
    const missing = r.missing.length ? ` ${plural(r.missing.length, 'title')} ${r.missing.length === 1 ? "isn't" : "aren't"} in Plex any more: ${r.missing.slice(0, 5).join(', ')}${r.missing.length > 5 ? '…' : ''}` : '';
    notify(into === 'replace' ? `Restored: ${r.added} back, ${r.removed} taken out.${missing}` : `Made “${r.title}” with ${plural(r.count, 'title')}.${missing}`, r.missing.length ? 'error' : 'ok');
    onRestored(r.ratingKey);
  };

  return (
    <div className="bk-copy">
      {onBack && <button className="link" onClick={onBack}>← All playlists that day</button>}
      <h3>{pl.title}</h3>
      <div className="muted small">{pick.label} · {plural(pl.entries.length, 'title')}</div>
      {pl.smart ? (
        <p className="muted">This is a smart playlist. Plex fills it from its rules, so there's nothing to restore.</p>
      ) : (
        <>
          {exists && !now && <div className="muted pad">Comparing with the playlist now…</div>}
          {d && (
            <div className="bk-diff">
              {d.same && <p>This copy is the same as the playlist now.</p>}
              {d.reordered && <p>Same titles as now, in a different order.</p>}
              {d.back.length > 0 && (
                <>
                  <h4>Gone since this copy ({d.back.length})</h4>
                  <ul>{d.back.slice(0, 200).map((i) => <li key={i}>{pl.entries[i].t}</li>)}</ul>
                </>
              )}
              {d.extra.length > 0 && now && (
                <>
                  <h4>Added since this copy ({d.extra.length})</h4>
                  <ul>{d.extra.slice(0, 200).map((i) => <li key={i}>{now[i].displayTitle}</li>)}</ul>
                </>
              )}
            </div>
          )}
          {!exists && <p className="muted">This playlist doesn't exist any more. You can make it again from this copy.</p>}
          <button className="link" onClick={() => setShowAll((x) => !x)}>{showAll ? 'Hide' : 'Show'} everything in this copy</button>
          {showAll && <ol className="bk-all">{pl.entries.map((e, i) => <li key={i}>{e.t}</li>)}</ol>}
          <div className="bk-actions">
            {exists && d && !d.same && (
              <button className="primary" onClick={() => restore('replace')}>Put “{pl.title}” back like this</button>
            )}
            <label className="new-name">
              <span>{exists ? 'Or as a new playlist' : 'New playlist'}</span>
              <input className="grow" value={title} onChange={(e) => setTitle(e.target.value)} />
              <button className={exists ? '' : 'primary'} disabled={!title.trim()} onClick={() => restore('new')}>Make it</button>
            </label>
          </div>
        </>
      )}
    </div>
  );
}
