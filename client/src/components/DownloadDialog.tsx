import { useState } from 'react';
import { api, errMsg } from '../api';
import { useApp } from '../ctx';
import type { DownloadQuality, Item } from '../types';
import { fmtDuration, plural } from '../util';
import { Modal } from './Modal';
import { rememberedVersion } from './VersionList';

const QUALITY: { id: DownloadQuality; label: string; kbps: number; note: string }[] = [
  { id: '1080', label: '1080p', kbps: 8000, note: 'best picture' },
  { id: '720', label: '720p', kbps: 4000, note: 'good on a laptop or phone' },
  { id: '480', label: '480p', kbps: 1500, note: 'smallest' },
];
const KEY = 'ppm.download.quality';

/** Most a download can be: the quality's bitrate cap plus stereo audio. Usually it's well under. */
const maxGb = (kbps: number, ms: number) => ((kbps + 192) * (ms / 1000)) / 8 / 1e6;

/**
 * Pick a quality (and, for a show, how many episodes) and queue the download. Plex converts it;
 * the Downloads tab shows progress and saves it as a file or keeps it in the browser.
 */
export function DownloadDialog({ items, many, onClose }: {
  /** Movies/episodes to download; with `many`, the episodes from where the show continues. */
  items: Item[];
  many?: boolean;
  onClose: () => void;
}) {
  const { acct, notify } = useApp();
  const [quality, setQuality] = useState<DownloadQuality>(() => (localStorage.getItem(KEY) as DownloadQuality) || '720');
  const [count, setCount] = useState(() => (many ? Math.min(items.length, 3) : items.length));
  const [busy, setBusy] = useState(false);
  const chosen = items.slice(0, count);
  const ms = chosen.reduce((a, i) => a + (i.duration ?? 0), 0);
  const counts = [...new Set([1, 3, 5, 10, items.length].filter((n) => n <= items.length))];

  const start = async () => {
    setBusy(true);
    localStorage.setItem(KEY, quality);
    try {
      const { added } = await api.addDownloads(
        acct!.id,
        quality,
        chosen.map((i) => ({
          ratingKey: i.ratingKey, type: i.type, title: i.title, displayTitle: i.displayTitle, grandparentTitle: i.grandparentTitle,
          parentIndex: i.parentIndex, index: i.index, year: i.year, thumb: i.thumb, duration: i.duration, mediaId: rememberedVersion(i.ratingKey),
        })),
      );
      notify(added ? `${plural(added, 'download')} added. Plex is converting; see the Downloads tab.` : 'Already in Downloads at that quality.', 'ok');
      onClose();
    } catch (e) {
      notify(errMsg(e), 'error');
      setBusy(false);
    }
  };

  return (
    <Modal
      title={items.length === 1 ? `Download: ${items[0].displayTitle}` : `Download episodes`}
      onClose={onClose}
      footer={
        <>
          <span className="muted small grow">Plex converts it to a browser-friendly MP4. You can then save it as a file or keep it in this browser.</span>
          <button onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy || !chosen.length} onClick={start}>Download</button>
        </>
      }
    >
      {many && (
        <label className="dl-row">
          <span>Episodes</span>
          <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {counts.map((n) => (
              <option key={n} value={n}>{n === items.length && n > 1 ? `All ${n} from ${code(items[0])}` : `Next ${plural(n, 'episode')} from ${code(items[0])}`}</option>
            ))}
          </select>
        </label>
      )}
      {many && <div className="muted small dl-list">{chosen.map((i) => code(i)).join(', ')}</div>}
      <div className="dl-quality">
        {QUALITY.map((q) => (
          <label key={q.id} className={`upnext-opt ${quality === q.id ? 'on' : ''}`}>
            <input type="radio" checked={quality === q.id} onChange={() => setQuality(q.id)} />
            <span className="grow"><strong>{q.label}</strong> <span className="muted small">· {q.note}</span></span>
            {ms > 0 && <span className="muted small nowrap">up to {Math.max(0.1, maxGb(q.kbps, ms)).toFixed(1)} GB</span>}
          </label>
        ))}
      </div>
      {ms > 0 && <p className="muted small">{fmtDuration(ms)} of video. Converting takes roughly a quarter of that, one title at a time.</p>}
    </Modal>
  );
}

const pad = (n?: number) => String(n ?? 0).padStart(2, '0');
const code = (i: Item) => (i.type === 'episode' ? `S${pad(i.parentIndex)}E${pad(i.index)}` : i.title);
