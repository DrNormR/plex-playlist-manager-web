import { useCallback, useEffect, useRef, useState } from 'react';
import { api, errMsg, thumbUrl } from '../api';
import { useApp } from '../ctx';
import type { DownloadJob, Item } from '../types';
import { Thumb } from '../components/Thumb';
import { Player, type PlayRequest } from '../components/Player';
import { canKeep, gb, keep, keptUrl, listKept, removeKept, storageInfo, type KeptCopy } from '../offline';
import { fmtClock, fmtDuration, fmtLeft, timeLeft } from '../util';

const STATE: Record<DownloadJob['state'], string> = {
  queued: 'Waiting',
  converting: 'Plex is converting',
  packing: 'Packing into one file',
  ready: 'Ready',
  failed: 'Failed',
};
const QLABEL: Record<string, string> = { '1080': '1080p', '720': '720p', '480': '480p' };

const asItem = (x: Pick<KeptCopy, 'ratingKey' | 'title' | 'displayTitle' | 'type' | 'grandparentTitle' | 'parentIndex' | 'index' | 'duration'>, localUrl: string, localId?: string): Item => ({
  ratingKey: x.ratingKey,
  title: x.title,
  displayTitle: x.displayTitle,
  type: x.type,
  grandparentTitle: x.grandparentTitle,
  parentIndex: x.parentIndex,
  index: x.index,
  duration: x.duration,
  localUrl,
  localId,
});

/**
 * Downloads: titles Plex is converting (or has converted) on this app's server, copies kept in
 * this browser for offline viewing, and playing any video file from this computer.
 * `offline`: no connection to the server, so only the browser's copies.
 */
export function DownloadsPage({ offline }: { offline?: boolean }) {
  const { acct, notify } = useApp();
  const acctId = acct?.id ?? '';
  const [jobs, setJobs] = useState<DownloadJob[] | null>(null);
  const [error, setError] = useState('');
  const [kept, setKept] = useState<KeptCopy[]>(listKept);
  const [space, setSpace] = useState<{ used: number; free: number } | null>(null);
  const [saving, setSaving] = useState<Record<string, number>>({});
  const savingSince = useRef<Record<string, number>>({});
  const aborts = useRef<Record<string, AbortController>>({});
  const [playing, setPlaying] = useState<PlayRequest | null>(null);
  const keepable = canKeep();

  const refreshKept = useCallback(() => {
    setKept(listKept());
    storageInfo().then(setSpace);
  }, []);
  useEffect(refreshKept, [refreshKept]);

  const load = useCallback(async () => {
    if (offline || !acctId) return;
    try {
      setJobs(await api.downloads(acctId));
      setError('');
    } catch (e) {
      setError(errMsg(e));
    }
  }, [acctId, offline]);
  const busy = (jobs ?? []).some((j) => j.state !== 'ready' && j.state !== 'failed');
  useEffect(() => {
    load();
    const t = setInterval(load, busy ? 3000 : 20000);
    return () => clearInterval(t);
  }, [load, busy]);
  useEffect(() => () => Object.values(aborts.current).forEach((a) => a.abort()), []);

  const keepJob = async (j: DownloadJob) => {
    const ac = new AbortController();
    aborts.current[j.id] = ac;
    setSaving((s) => ({ ...s, [j.id]: 0 }));
    savingSince.current[j.id] = Date.now();
    try {
      await keep(
        { id: j.id, acctId, ratingKey: j.ratingKey, title: j.title, displayTitle: j.displayTitle, type: j.type, grandparentTitle: j.grandparentTitle, parentIndex: j.parentIndex, index: j.index, duration: j.duration, quality: j.quality },
        api.downloadUrl(acctId, j.id),
        thumbUrl(acctId, j.thumb, 80, 120) || undefined,
        (done, total) => setSaving((s) => ({ ...s, [j.id]: total ? done / total : 0 })),
        ac.signal,
      );
      notify(`Kept in this browser: ${j.displayTitle}`, 'ok');
    } catch (e) {
      if (!ac.signal.aborted) notify(errMsg(e), 'error');
    } finally {
      delete aborts.current[j.id];
      setSaving((s) => {
        const n = { ...s };
        delete n[j.id];
        return n;
      });
      refreshKept();
    }
  };

  const removeJob = async (j: DownloadJob) => {
    const what = j.state === 'ready' ? 'Delete the copy on the server?' : 'Cancel this download?';
    if (!confirm(`${what}\n\n${j.displayTitle}`)) return;
    try {
      await api.deleteDownload(acctId, j.id);
      load();
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  const playKept = async (c: KeptCopy) => {
    try {
      setPlaying({ queue: [asItem(c, await keptUrl(c.id), c.id)], index: 0, offset: c.position && c.duration && c.duration - c.position > 30_000 ? c.position : 0 });
    } catch (e) {
      notify(`Couldn't open the copy: ${errMsg(e)}`, 'error');
    }
  };

  const openFile = (f: File | undefined) => {
    if (!f) return;
    const name = f.name.replace(/\.[^.]+$/, '');
    setPlaying({ queue: [{ ratingKey: '', title: name, displayTitle: name, type: 'clip', localUrl: URL.createObjectURL(f) }], index: 0, offset: 0 });
  };

  const isKept = (id: string) => kept.some((c) => c.id === id);
  /** Downloads Plex will do before this one (one at a time, in the order they were added). */
  const ahead = (j: DownloadJob) => (jobs ?? []).filter((x) => x.createdAt < j.createdAt && (x.state === 'queued' || x.state === 'converting' || x.state === 'packing')).length;

  return (
    <div className="page narrow downloads">
      {playing && (
        <Player
          req={playing}
          onClose={() => {
            const u = playing.queue[0].localUrl;
            if (u?.startsWith('blob:')) URL.revokeObjectURL(u);
            setPlaying(null);
            refreshKept();
          }}
        />
      )}

      {offline && (
        <div className="banner">You're offline (Plex Manager can't reach its server). The copies kept in this browser still play.</div>
      )}

      {!offline && (
        <section>
          <h2>On the server</h2>
          <p className="muted small">
            Use <strong>⬇ Download…</strong> on a movie, episode or show. Plex converts it here, one at a time; finished copies are deleted after a week.
          </p>
          {error && <div className="banner error">{error}</div>}
          {jobs && !jobs.length && <div className="muted">Nothing downloaded yet.</div>}
          <div className="dl-jobs">
            {(jobs ?? []).map((j) => (
              <div key={j.id} className="dl-job">
                <Thumb acct={acctId} path={j.thumb} w={40} h={60} />
                <div className="grow">
                  <div className="ellipsis"><strong>{j.displayTitle}</strong></div>
                  <div className="muted small">
                    {QLABEL[j.quality]}
                    {j.duration ? ` · ${fmtDuration(j.duration)}` : ''}
                    {j.size ? ` · ${gb(j.size)}` : ''}
                    {' · '}
                    <span className={j.state === 'failed' ? 'err-text' : ''}>
                      {STATE[j.state]}
                      {j.state === 'converting' ? ` ${Math.floor(j.progress * 100)}%` : ''}
                      {j.state === 'converting' && timeLeft(j.startedAt, j.progress, Date.now(), j.progressAtStart) !== null ? ` · ${fmtLeft(timeLeft(j.startedAt, j.progress, Date.now(), j.progressAtStart))}` : ''}
                      {j.state === 'converting' && (j.progressAtStart ?? 0) > 0 ? ' · carried on after a restart' : ''}
                      {j.state === 'queued' && ahead(j) ? ` (${ahead(j)} ahead)` : ''}
                    </span>
                    {j.error ? `: ${j.error}` : ''}
                  </div>
                  {(j.state === 'converting' || j.id in saving) && (
                    <div className="dl-bar"><div style={{ width: `${((j.id in saving ? saving[j.id] : j.progress) * 100).toFixed(1)}%` }} /></div>
                  )}
                  {j.id in saving && (
                    <div className="muted small">
                      Saving into this browser… {Math.floor(saving[j.id] * 100)}%
                      {timeLeft(savingSince.current[j.id], saving[j.id]) !== null ? ` · ${fmtLeft(timeLeft(savingSince.current[j.id], saving[j.id]))}` : ''}
                    </div>
                  )}
                </div>
                <div className="dl-actions">
                  {j.state === 'ready' && (
                    <>
                      <button className="small-btn primary" onClick={() => setPlaying({ queue: [asItem(j, api.downloadUrl(acctId, j.id))], index: 0, offset: 0 })}>▶ Play</button>
                      <a className="small-btn btn-link" href={api.downloadUrl(acctId, j.id, true)} download={j.fileName} title={`Save “${j.fileName}” to this computer`}>⬇ Save file</a>
                      {keepable &&
                        (j.id in saving ? (
                          <button className="small-btn" onClick={() => aborts.current[j.id]?.abort()}>Stop</button>
                        ) : (
                          <button className="small-btn" disabled={isKept(j.id)} onClick={() => keepJob(j)} title="Copy it into this browser to watch without a connection">
                            {isKept(j.id) ? '✓ In this browser' : 'Keep in browser'}
                          </button>
                        ))}
                    </>
                  )}
                  {j.state === 'failed' && <button className="small-btn" onClick={() => api.retryDownload(acctId, j.id).then(load, (e) => notify(errMsg(e), 'error'))}>Try again</button>}
                  <button className="icon" onClick={() => removeJob(j)} title={j.state === 'ready' || j.state === 'failed' ? 'Delete from the server' : 'Cancel'}>✕</button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <section>
        <h2>In this browser</h2>
        {!keepable ? (
          <p className="muted small">
            Browsers only keep videos for offline viewing on a secure (https) address. Open Plex Manager at its https address (e.g. through Cloudflare) to use this. <strong>Save file</strong> works anywhere.
          </p>
        ) : (
          <p className="muted small">
            These play without a connection to home: open Plex Manager in this browser when you're offline.
            {space && ` ${gb(space.used)} used, ${gb(space.free)} free.`}
          </p>
        )}
        {keepable && !kept.length && <div className="muted">None yet. Use <strong>Keep in browser</strong> on a finished download.</div>}
        <div className="dl-jobs">
          {kept.map((c) => (
            <div key={c.id} className="dl-job">
              {c.poster ? <img className="dl-poster" src={c.poster} alt="" /> : <div className="dl-poster" />}
              <div className="grow">
                <div className="ellipsis"><strong>{c.displayTitle}</strong></div>
                <div className="muted small">
                  {QLABEL[c.quality] ?? c.quality} · {gb(c.size)}
                  {c.duration ? ` · ${fmtDuration(c.duration)}` : ''}
                  {c.position ? ` · at ${fmtClock(c.position)}` : ''}
                </div>
              </div>
              <div className="dl-actions">
                <button className="small-btn primary" onClick={() => playKept(c)}>▶ {c.position ? 'Resume' : 'Play'}</button>
                <button
                  className="icon"
                  title="Delete from this browser"
                  onClick={() => confirm(`Delete this copy from the browser?\n\n${c.displayTitle}`) && removeKept(c.id).then(refreshKept)}
                >
                  ✕
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2>A video file on this computer</h2>
        <label className="small-btn btn-link file-pick">
          Open a video file…
          <input type="file" accept="video/*,.mkv,.mp4,.m4v,.webm,.mov" onChange={(e) => (openFile(e.target.files?.[0]), (e.target.value = ''))} />
        </label>
        <p className="muted small">Plays a saved download (or any MP4/WebM) in Plex Manager's player. Browsers can't play most MKV or HEVC files.</p>
      </section>
    </div>
  );
}
