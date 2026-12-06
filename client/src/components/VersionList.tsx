import type { MediaVersion } from '../types';
import { fmtClock, fmtDuration } from '../util';

/** "2h 01m" for long items, "0:08" for short ones. */
const len = (ms?: number) => (!ms ? '' : ms >= 60_000 ? fmtDuration(ms) : fmtClock(ms));

const key = (rk: string) => `ppm.version.${rk}`;
/** The version last chosen for a title (kept in this browser), if any. */
export const rememberedVersion = (rk: string) => localStorage.getItem(key(rk)) ?? undefined;
export const rememberVersion = (rk: string, mediaId: string) => localStorage.setItem(key(rk), mediaId);

export function fmtSize(bytes?: number) {
  if (!bytes) return '';
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.round(bytes / 1e6)} MB`;
}
const channels = (n?: number) => (!n ? '' : n === 1 ? 'Mono' : n === 2 ? 'Stereo' : n === 6 ? '5.1' : n === 8 ? '7.1' : `${n} ch`);
const res = (v: MediaVersion) => {
  const r = String(v.videoResolution ?? '').toLowerCase();
  if (r === '4k') return '4K';
  if (r === 'sd') return 'SD';
  return r ? `${r}p` : v.height ? `${v.height}p` : '';
};
const up = (s?: string) => (s ? s.toUpperCase() : '');

/** One line describing a version, e.g. "1080p HEVC · AAC 5.1 · 2h 01m · 4.21 GB". */
export function versionLabel(v: MediaVersion) {
  return [
    [res(v), up(v.videoCodec)].filter(Boolean).join(' '),
    [up(v.audioCodec), channels(v.audioChannels)].filter(Boolean).join(' '),
    len(v.duration),
    fmtSize(v.size),
    v.edition,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The versions of a title with all their details, for choosing which to play. */
export function VersionList({ versions, current, onPick }: {
  versions: MediaVersion[];
  current?: string;
  onPick: (v: MediaVersion) => void;
}) {
  return (
    <div className="versions">
      {versions.map((v) => {
        const on = v.id === current;
        return (
          <div key={v.id} className={`version ${on ? 'on' : ''}`}>
            <div className="version-head">
              <strong>Version {v.index + 1}</strong>
              <span className="muted small">{versionLabel(v)}</span>
              <span className="spacer" />
              {on ? <span className="tag">playing</span> : <button className="primary" onClick={() => onPick(v)}>Play this version</button>}
            </div>
            <table className="version-table">
              <tbody>
                <tr><td>File</td><td className="version-file">{v.fileName || '—'}</td></tr>
                <tr><td>Location</td><td className="muted small version-file">{v.file || '—'}</td></tr>
                <tr><td>Run time</td><td>{v.duration ? `${len(v.duration)}${v.duration >= 60_000 ? ` (${fmtClock(v.duration)})` : ''}` : '—'}</td></tr>
                <tr><td>Video</td><td>{[res(v), up(v.videoCodec), v.width && v.height ? `${v.width}×${v.height}` : '', v.videoFrameRate ? `${v.videoFrameRate}` : ''].filter(Boolean).join(' · ') || '—'}</td></tr>
                <tr><td>Audio</td><td>{[up(v.audioCodec), channels(v.audioChannels)].filter(Boolean).join(' ') || '—'}</td></tr>
                <tr><td>Bitrate</td><td>{v.bitrate ? `${(v.bitrate / 1000).toFixed(1)} Mbps` : '—'}</td></tr>
                <tr><td>Size</td><td>{fmtSize(v.size) || '—'}</td></tr>
                <tr><td>Container</td><td>{up(v.container) || '—'}{v.parts > 1 ? ` · ${v.parts} parts (only the first plays here)` : ''}</td></tr>
                {v.edition && <tr><td>Edition</td><td>{v.edition}</td></tr>}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}
