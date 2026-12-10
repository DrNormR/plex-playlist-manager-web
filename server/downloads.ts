import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import type { Request, Response, Router } from 'express';
import { getConfig, type Account } from './config.js';
import { PlexError, plexHeaders } from './plex.js';

/**
 * Downloads: Plex converts a title to browser-friendly H.264 (through its HLS transcoder, at the
 * chosen quality), this server collects the pieces in order and packs them into one MP4 with
 * ffmpeg. The MP4 can then be saved as a file or kept inside the browser for offline viewing.
 * One conversion runs at a time; finished files are removed after a week.
 */

const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
const DIR = path.join(DATA_DIR, 'downloads');
const JOBS = path.join(DIR, 'jobs.json');
const KEEP_MS = 7 * 86400_000;

export const QUALITIES = {
  '1080': { label: '1080p', resolution: '1920x1080', bitrate: 8000 },
  '720': { label: '720p', resolution: '1280x720', bitrate: 4000 },
  '480': { label: '480p', resolution: '854x480', bitrate: 1500 },
} as const;
export type Quality = keyof typeof QUALITIES;

export interface DownloadJob {
  id: string;
  acctId: string;
  ratingKey: string;
  mediaId?: string;
  quality: Quality;
  title: string;
  displayTitle: string;
  type: string;
  grandparentTitle?: string;
  parentIndex?: number;
  index?: number;
  year?: number;
  thumb?: string;
  duration?: number;
  state: 'queued' | 'converting' | 'packing' | 'ready' | 'failed';
  /** 0..1 while converting. */
  progress: number;
  /** When converting started (ms), for the time-left estimate. */
  startedAt?: number;
  error?: string;
  size?: number;
  createdAt: number;
  readyAt?: number;
}

let jobs: DownloadJob[] = [];
let running: { id: string; abort: AbortController } | null = null;

const save = () => {
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(JOBS, JSON.stringify(jobs, null, 1));
};
const jobDir = (j: DownloadJob) => path.join(DIR, j.id);
export const mp4Of = (j: DownloadJob) => path.join(jobDir(j), 'video.mp4');

function load() {
  try {
    jobs = JSON.parse(fs.readFileSync(JOBS, 'utf8'));
  } catch {
    jobs = [];
  }
  // Interrupted by a restart: start those again.
  for (const j of jobs) if (j.state === 'converting' || j.state === 'packing') Object.assign(j, { state: 'queued', progress: 0 });
}

const remove = (j: DownloadJob) => {
  fs.rmSync(jobDir(j), { recursive: true, force: true });
  jobs = jobs.filter((x) => x !== j);
  save();
};

function cleanup() {
  const now = Date.now();
  for (const j of [...jobs]) if (j.state === 'ready' && now - (j.readyAt ?? now) > KEEP_MS) remove(j);
}

/** File name for "Save file": "Show - S01E02 - Title (720p).mp4" or "Movie (1999) (720p).mp4". */
export function fileNameOf(j: Pick<DownloadJob, 'type' | 'title' | 'grandparentTitle' | 'parentIndex' | 'index' | 'year' | 'quality'>) {
  const pad = (n?: number) => String(n ?? 0).padStart(2, '0');
  const base =
    j.type === 'episode'
      ? `${j.grandparentTitle} - S${pad(j.parentIndex)}E${pad(j.index)} - ${j.title}`
      : `${j.title}${j.year ? ` (${j.year})` : ''}`;
  return `${base} (${QUALITIES[j.quality].label}).mp4`.replace(/[\\/:*?"<>|]+/g, '').replace(/\s+/g, ' ').trim();
}

const NL = '\n';

async function convert(j: DownloadJob, acct: Account, signal: AbortSignal) {
  const cfg = getConfig();
  const S = cfg.serverUrl;
  const T = acct.serverToken;
  const q = QUALITIES[j.quality];
  const session = crypto.randomUUID();
  const headers = {
    ...plexHeaders(T),
    'X-Plex-Client-Identifier': `${cfg.clientId}-download`,
    'X-Plex-Platform': 'Chrome',
    'X-Plex-Device-Name': 'Plex Manager (download)',
    'X-Plex-Product': 'Plex Manager',
    'Accept-Encoding': 'identity',
  };
  // Which version: the chosen one, else the first.
  const meta = await (await fetch(`${S}/library/metadata/${j.ratingKey}`, { headers: { ...headers, Accept: 'application/json' }, signal })).json();
  const m = meta?.MediaContainer?.Metadata?.[0];
  if (!m) throw new Error('Title not found in Plex');
  const mediaIndex = Math.max(0, ((m.Media ?? []) as any[]).findIndex((x) => String(x.id) === j.mediaId));
  const params = new URLSearchParams({
    path: `/library/metadata/${j.ratingKey}`,
    mediaIndex: String(mediaIndex),
    partIndex: '0',
    protocol: 'hls',
    directPlay: '0',
    directStream: '1', // keep H.264 video as it is when it fits the chosen quality
    directStreamAudio: '0', // always browser-friendly stereo
    videoQuality: '100',
    videoResolution: q.resolution,
    maxVideoBitrate: String(q.bitrate),
    subtitleSize: '100',
    audioBoost: '100',
    location: 'lan',
    subtitles: 'burn', // the profile's chosen subtitles, drawn in
    session,
    'X-Plex-Session-Identifier': session,
    'X-Plex-Platform': 'Chrome',
    'X-Plex-Product': 'Plex Web',
    'X-Plex-Client-Identifier': `${cfg.clientId}-download`,
    'X-Plex-Token': T,
  });
  const get = async (url: string, timeoutMs: number) => {
    const ac = AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]);
    const r = await fetch(url, { headers, signal: ac });
    if (!r.ok) throw new Error(`Plex answered ${r.status}`);
    return r;
  };
  await (await get(`${S}/video/:/transcode/universal/decision?${params}`, 30_000)).text();
  const master = await (await get(`${S}/video/:/transcode/universal/start.m3u8?${params}`, 30_000)).text();
  const sub = master.split(NL).find((l) => l && !l.startsWith('#'));
  if (!sub) throw new Error('Plex did not start converting');
  const indexUrl = `${S}/video/:/transcode/universal/${sub.trim()}`;
  const index = await (await get(`${indexUrl}${indexUrl.includes('?') ? '&' : '?'}X-Plex-Token=${T}`, 60_000)).text();
  const segs = index.split(NL).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
  if (!segs.length) throw new Error('Plex sent an empty playlist');
  const base = indexUrl.replace(/[^/]*$/, '').replace(/\?.*$/, '');

  const dir = jobDir(j);
  fs.mkdirSync(dir, { recursive: true });
  const tsFile = path.join(dir, 'video.ts');
  const out = fs.createWriteStream(tsFile);
  try {
    for (let i = 0; i < segs.length; i++) {
      let buf: Buffer | null = null;
      for (let tries = 0; !buf; tries++) {
        try {
          // Plex answers a piece once it has converted it; the first can take a while to start.
          const r = await get(`${base}${segs[i]}${segs[i].includes('?') ? '&' : '?'}X-Plex-Token=${T}`, 180_000);
          buf = Buffer.from(await r.arrayBuffer());
        } catch (e) {
          if (signal.aborted || tries >= 2) throw e;
          await new Promise((ok) => setTimeout(ok, 3000));
        }
      }
      if (!out.write(buf)) await new Promise((ok) => out.once('drain', ok));
      j.progress = (i + 1) / segs.length;
      if (i % 20 === 0) save();
    }
  } finally {
    await new Promise((ok) => out.end(ok));
    fetch(`${S}/video/:/transcode/universal/stop?session=${session}&X-Plex-Token=${T}`, { headers }).catch(() => {});
  }

  // One MP4, playable while it downloads (index at the front).
  j.state = 'packing';
  save();
  await new Promise<void>((ok, fail) => {
    const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', tsFile, '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-movflags', '+faststart', mp4Of(j)]);
    let err = '';
    ff.stderr.on('data', (d) => (err += d).length > 4000 && (err = err.slice(-4000)));
    ff.on('error', (e) => fail(new Error(`ffmpeg is missing (${e.message})`)));
    ff.on('close', (code) => (code === 0 ? ok() : fail(new Error(`Packing failed: ${err.trim().split('\n').pop() || code}`))));
    signal.addEventListener('abort', () => ff.kill('SIGKILL'), { once: true });
  });
  fs.rmSync(tsFile, { force: true });
  j.size = fs.statSync(mp4Of(j)).size;
}

async function worker() {
  if (running) return;
  const j = jobs.find((x) => x.state === 'queued');
  if (!j) return;
  const acct = getConfig().accounts.find((a) => a.id === j.acctId);
  const abort = new AbortController();
  running = { id: j.id, abort };
  Object.assign(j, { state: 'converting', progress: 0, error: undefined, startedAt: Date.now() });
  save();
  try {
    if (!acct) throw new Error('That profile was removed');
    await convert(j, acct, abort.signal);
    Object.assign(j, { state: 'ready', progress: 1, readyAt: Date.now() });
    console.log(`[download] ready: ${j.displayTitle} (${QUALITIES[j.quality].label}, ${((j.size ?? 0) / 1e9).toFixed(2)} GB)`);
  } catch (e: any) {
    if (jobs.includes(j)) {
      Object.assign(j, { state: 'failed', error: abort.signal.aborted ? 'Cancelled' : String(e?.message ?? e) });
      fs.rmSync(path.join(jobDir(j), 'video.ts'), { force: true });
      console.warn(`[download] failed: ${j.displayTitle}: ${j.error}`);
    }
  } finally {
    running = null;
    if (jobs.includes(j)) save();
    setImmediate(worker);
  }
}

export function registerDownloadRoutes(router: Router, account: (req: Request) => Account) {
  load();
  cleanup();
  setInterval(cleanup, 3600_000).unref();
  setImmediate(worker);

  const mine = (req: Request) => {
    const acct = account(req);
    return jobs.filter((j) => j.acctId === acct.id);
  };
  const find = (req: Request) => {
    const j = mine(req).find((x) => x.id === String(req.params.id));
    if (!j) throw new PlexError(404, 'Download not found');
    return j;
  };

  router.get('/downloads', (req, res) => {
    res.json(mine(req).map((j) => ({ ...j, fileName: fileNameOf(j) })));
  });

  /** Queue titles (movies/episodes) to download at a quality. */
  router.post('/downloads', (req, res) => {
    const acct = account(req);
    const quality = String(req.body?.quality ?? '720') as Quality;
    if (!(quality in QUALITIES)) throw new PlexError(400, 'Bad quality');
    const items: any[] = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) throw new PlexError(400, 'Nothing to download');
    const added: DownloadJob[] = [];
    for (const it of items.slice(0, 200)) {
      const rk = String(it?.ratingKey ?? '');
      if (!/^\d+$/.test(rk)) continue;
      if (!['movie', 'episode', 'clip'].includes(String(it.type))) continue;
      // Already queued or done at this quality: keep that one.
      if (jobs.some((j) => j.acctId === acct.id && j.ratingKey === rk && j.quality === quality && j.state !== 'failed')) continue;
      const j: DownloadJob = {
        id: crypto.randomUUID(),
        acctId: acct.id,
        ratingKey: rk,
        mediaId: it.mediaId ? String(it.mediaId) : undefined,
        quality,
        title: String(it.title ?? ''),
        displayTitle: String(it.displayTitle ?? it.title ?? ''),
        type: String(it.type),
        grandparentTitle: it.grandparentTitle,
        parentIndex: it.parentIndex,
        index: it.index,
        year: it.year,
        thumb: it.thumb,
        duration: it.duration,
        state: 'queued',
        progress: 0,
        createdAt: Date.now(),
      };
      jobs.push(j);
      added.push(j);
    }
    save();
    setImmediate(worker);
    res.json({ added: added.length });
  });

  /** Try a failed download again. */
  router.post('/downloads/:id/retry', (req, res) => {
    const j = find(req);
    if (j.state === 'failed') Object.assign(j, { state: 'queued', progress: 0, error: undefined });
    save();
    setImmediate(worker);
    res.json({ ok: true });
  });

  /** Cancel (if converting) and delete the server's copy. */
  router.delete('/downloads/:id', (req, res) => {
    const j = find(req);
    if (running?.id === j.id) running.abort.abort();
    remove(j);
    res.json({ ok: true });
  });

  /** The MP4: streamed for playing or keeping in the browser, or as a file with ?save=1. */
  router.get('/downloads/:id/file', (req: Request, res: Response) => {
    const j = find(req);
    if (j.state !== 'ready') throw new PlexError(409, 'Not ready yet');
    if (req.query.save === '1') res.attachment(fileNameOf(j));
    res.sendFile(mp4Of(j), { headers: { 'Cache-Control': 'private, no-store' } });
  });
}
