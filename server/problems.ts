import fs from 'node:fs';
import path from 'node:path';
import type { Response, Router } from 'express';
import { PlexError, type Pms } from './plex.js';
import { queuedKeys } from './optimize.js';

// "Problem files": titles your Plex PC has to convert while you watch and can only just keep up
// with, now that hardware decoding is off: HEVC that is 10-bit ("main 10") or 4K. Plex's
// Optimize makes an easy H.264 copy of them ahead of time.

const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
const FILE = path.join(DATA_DIR, 'problem-files.json');

export interface ProblemTitle {
  rk: string;
  type: 'movie' | 'episode';
  title: string;
  year?: number;
  library: string;
  sectionId: string;
  show?: string;
  showKey?: string;
  seasonKey?: string;
  season?: number;
  episode?: number;
  /** "4k", "1080", … of the original. */
  res: string;
  tenBit: boolean;
  duration?: number;
  watched: boolean;
  /** Has a version Plex optimized. */
  optimized: boolean;
}
interface ScanResult {
  scannedAt: number;
  items: ProblemTitle[];
  libraries: { id: string; title: string; type: string }[];
}

/** Whether a listing entry is a problem file, from its versions. Pure, for testing. */
export function classify(m: any): { problem: boolean; tenBit: boolean; res: string; optimized: boolean } {
  const media: any[] = m?.Media ?? [];
  const originals = media.filter((x) => Number(x.proxyType) !== 42);
  const hevc = originals.filter((x) => String(x.videoCodec).toLowerCase() === 'hevc');
  const tenBit = hevc.some((x) => /10/.test(String(x.videoProfile ?? '')));
  const fourK = hevc.some((x) => String(x.videoResolution).toLowerCase() === '4k');
  // A title that also has a plain (non-HEVC) original plays that one: not a problem.
  const easyOriginal = originals.some((x) => String(x.videoCodec).toLowerCase() !== 'hevc');
  return {
    problem: (tenBit || fourK) && !easyOriginal,
    tenBit,
    res: String(hevc[0]?.videoResolution ?? originals[0]?.videoResolution ?? ''),
    optimized: media.some((x) => Number(x.proxyType) === 42),
  };
}

let cache: ScanResult | null = null;
let scanning: Promise<ScanResult> | null = null;
let progress = '';
let lastError = '';

function load() {
  if (cache) return cache;
  try {
    cache = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    cache = null;
  }
  return cache;
}

async function scan(p: Pms): Promise<ScanResult> {
  const secs: any[] = ((await p.get('/library/sections'))?.MediaContainer?.Directory ?? []).filter((d: any) => d.type === 'movie' || d.type === 'show');
  const items: ProblemTitle[] = [];
  for (const [n, d] of secs.entries()) {
    progress = `${d.title} (${n + 1} of ${secs.length})`;
    const { items: found } = await p.getAll(`/library/sections/${d.key}/all`, { type: d.type === 'movie' ? 1 : 4, videoCodec: 'hevc' });
    for (const m of found) {
      const c = classify(m);
      if (!c.problem) continue;
      const ep = m.type === 'episode';
      items.push({
        rk: String(m.ratingKey),
        type: ep ? 'episode' : 'movie',
        title: String(m.title ?? ''),
        year: m.year,
        library: String(d.title),
        sectionId: String(d.key),
        show: ep ? m.grandparentTitle : undefined,
        showKey: ep && m.grandparentRatingKey ? String(m.grandparentRatingKey) : undefined,
        seasonKey: ep && m.parentRatingKey ? String(m.parentRatingKey) : undefined,
        season: ep ? m.parentIndex : undefined,
        episode: ep ? m.index : undefined,
        res: c.res,
        tenBit: c.tenBit,
        duration: m.duration,
        watched: !!m.viewCount,
        optimized: c.optimized,
      });
    }
  }
  const result: ScanResult = { scannedAt: Date.now(), items, libraries: secs.map((d) => ({ id: String(d.key), title: String(d.title), type: String(d.type) })) };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(result));
  cache = result;
  return result;
}

function startScan(p: Pms) {
  if (scanning) return scanning;
  lastError = '';
  scanning = scan(p)
    .catch((e) => {
      lastError = e instanceof Error ? e.message : String(e);
      throw e;
    })
    .finally(() => {
      scanning = null;
      progress = '';
    });
  scanning.catch(() => {});
  return scanning;
}

export function registerProblemRoutes(router: Router, admin: (res: Response) => Pms) {
  /** The last scan (starting one if there's none), and what's waiting in Plex's optimize list. */
  router.get('/problem-files', async (_req, res) => {
    const p = admin(res);
    const c = load();
    if (!c && !scanning) startScan(p);
    let queued: string[] = [];
    try {
      queued = await queuedKeys(p);
    } catch {
      /* the list can be missing on a fresh server */
    }
    res.json({ ...(c ?? { scannedAt: 0, items: [], libraries: [] }), queued, scanning: !!scanning, progress, error: lastError || undefined });
  });

  router.post('/problem-files/scan', async (_req, res) => {
    startScan(admin(res));
    res.json({ scanning: true });
  });

  /** After optimizing: re-read a few titles so they show as optimized without a full rescan. */
  router.post('/problem-files/refresh', async (req, res) => {
    const c = load();
    if (!c) throw new PlexError(409, 'No scan yet');
    const p = admin(res);
    const want = new Set((Array.isArray(req.body?.ratingKeys) ? req.body.ratingKeys : []).map(String));
    for (const it of c.items) {
      if (!want.has(it.rk)) continue;
      const m = (await p.get(`/library/metadata/${it.rk}`).catch(() => null))?.MediaContainer?.Metadata?.[0];
      if (m) Object.assign(it, { optimized: classify(m).optimized, watched: !!m.viewCount });
    }
    fs.writeFileSync(FILE, JSON.stringify(c));
    res.json({ ok: true });
  });
}
