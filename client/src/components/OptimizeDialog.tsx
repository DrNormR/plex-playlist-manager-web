import { useCallback, useEffect, useState } from 'react';
import { api, errMsg } from '../api';
import { useApp } from '../ctx';
import type { Item, OptimizeStatus } from '../types';
import { Modal } from './Modal';

type Target = 'tv' | 'mobile' | 'original';
const TARGETS: { id: Target; label: string; note: string }[] = [
  { id: 'tv', label: 'Optimized for TV', note: '1080p, up to about 3.6 GB per hour' },
  { id: 'mobile', label: 'Optimized for Mobile', note: '720p, up to about 1.8 GB per hour' },
  { id: 'original', label: 'Original Quality', note: 'same size picture (4K stays 4K), largest' },
];

/**
 * Ask Plex to make an easy-to-play copy (MP4, H.264) of a title, kept as another version next to
 * the original. Fixes files that stall or won't seek in the browser (e.g. 10-bit HEVC).
 */
export function OptimizeDialog({ item, onClose }: { item: Item; onClose: () => void }) {
  const { acct, notify } = useApp();
  const [status, setStatus] = useState<OptimizeStatus | null>(null);
  const [error, setError] = useState('');
  const [target, setTarget] = useState<Target>('tv');
  const [unwatched, setUnwatched] = useState(true);
  const [busy, setBusy] = useState(false);
  const group = item.type === 'show' || item.type === 'season';

  const load = useCallback(
    () => api.optimizeStatus(acct!.id, item.ratingKey).then(setStatus, (e) => setError(errMsg(e))),
    [acct, item.ratingKey],
  );
  useEffect(() => {
    load();
  }, [load]);
  // Keep the progress fresh while something is waiting.
  const waiting = status?.requests.some((r) => r.done < r.total);
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(load, 10_000);
    return () => clearInterval(t);
  }, [waiting, load]);

  const start = async () => {
    setBusy(true);
    try {
      await api.optimize(acct!.id, item.ratingKey, target, group && unwatched);
      notify(`Plex will optimize ${item.displayTitle}. It works on these in the background.`, 'ok');
      await load();
    } catch (e) {
      notify(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const cancel = async (id: string) => {
    if (!confirm('Withdraw this request? Plex stops working on it.')) return;
    try {
      await api.cancelOptimize(acct!.id, id);
      await load();
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  return (
    <Modal
      title={`Optimize: ${item.displayTitle}`}
      onClose={onClose}
      footer={
        <>
          <span className="grow" />
          <button onClick={onClose}>Close</button>
          <button className="primary" disabled={busy} onClick={start}>Optimize</button>
        </>
      }
    >
      <p className="small">
        Plex makes an extra copy that plays smoothly in the browser (MP4, H.264) and keeps it as another version next to the original. Use it for
        files that stall, won't seek or won't start. Plex Manager plays that copy automatically when the original can't play directly.
      </p>
      {error && <div className="banner error">{error}</div>}
      {status && (status.versions.length > 0 || status.requests.length > 0) && (
        <div className="opt-status">
          {status.versions.map((v) => (
            <div key={v.id} className="small">✓ Has an optimized copy: <strong>{v.title}</strong>{v.resolution ? ` (${v.resolution})` : ''}</div>
          ))}
          {status.requests.map((r) => (
            <div key={r.id} className="small opt-req">
              <span className="grow">
                {r.done >= r.total && r.total > 0 ? '✓ Done' : r.total ? `Working: ${r.done} of ${r.total} done` : 'Waiting for Plex'}
                {' · '}{r.target}{r.whole ? ' (whole show/season)' : ''}
                {r.failed.length > 0 && <span className="err-text"> · {r.failed.length} failed</span>}
              </span>
              {r.done < r.total && <button className="link" onClick={() => cancel(r.id)}>Withdraw</button>}
            </div>
          ))}
        </div>
      )}
      <div className="dl-quality">
        {TARGETS.map((t) => (
          <label key={t.id} className={`upnext-opt ${target === t.id ? 'on' : ''}`}>
            <input type="radio" checked={target === t.id} onChange={() => setTarget(t.id)} />
            <span className="grow"><strong>{t.label}</strong> <span className="muted small">· {t.note}</span></span>
          </label>
        ))}
      </div>
      {group && (
        <label className="small">
          <input type="checkbox" checked={unwatched} onChange={(e) => setUnwatched(e.target.checked)} /> Only unwatched episodes
        </label>
      )}
      <p className="muted small">
        The copy goes in a “Plex Versions” folder beside the original and uses extra disk space. Manage or delete copies in Plex: Settings → Optimized Versions.
      </p>
    </Modal>
  );
}
