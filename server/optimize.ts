import type { Response, Router } from 'express';
import { PlexError, type Pms } from './plex.js';

/**
 * Plex's "Optimize": Plex makes an extra, easy-to-play copy of a title (MP4, H.264) and keeps it
 * as another version next to the original. Requests go into the server's "Background Processing"
 * list, which Plex works through by itself. Needs the server admin.
 */

/** Plex's built-in optimize targets (their tag ids). */
export const TARGETS = { tv: 2, mobile: 1, original: 3 } as const;
export type Target = keyof typeof TARGETS;

/** ratingKeys a queue entry covers: its Location uri ends with /library/metadata/<keys, comma separated>. */
export function keysOfUri(uri: string): string[] {
  const m = /\/library\/metadata\/([\d,]+)\s*$/.exec(decodeURIComponent(uri));
  return m ? m[1].split(',') : [];
}

/** Optimized versions are the title's versions that Plex marked as made for a target. */
export const optimizedOf = (m: any) =>
  ((m?.Media ?? []) as any[]).filter((x) => Number(x.proxyType) === 42).map((x) => ({ id: String(x.id), title: String(x.title ?? x.target ?? 'Optimized'), resolution: x.videoResolution as string | undefined }));

/** The key of Plex's Background Processing list, e.g. /playlists/7353/items. */
export async function queueKey(p: Pms) {
  const j = await p.get('/playlists', { type: 42 });
  const key = j?.MediaContainer?.Metadata?.[0]?.key;
  if (!key) throw new PlexError(502, "Plex didn't show its Background Processing list.");
  return String(key);
}

const sectionsOf = async (p: Pms): Promise<any[]> => (await p.get('/library/sections'))?.MediaContainer?.Directory ?? [];

/** ratingKeys with an optimize request in Plex's list (a show's or season's key covers its episodes). */
export async function queuedKeys(p: Pms) {
  const items: any[] = (await p.get(await queueKey(p)))?.MediaContainer?.Item ?? [];
  return [...new Set(items.flatMap((it) => keysOfUri(String(it.Location?.uri ?? ''))))];
}

/** Put one title (or a show/season) in Plex's optimize list. */
export async function requestOptimize(p: Pms, rk: string, target: Target, unwatched: boolean, ctx?: { sections: any[]; queue: string }) {
  const m = (await p.get(`/library/metadata/${rk}`))?.MediaContainer?.Metadata?.[0];
  if (!m) throw new PlexError(404, 'Title not found');
  const sec = (ctx?.sections ?? (await sectionsOf(p))).find((d: any) => String(d.key) === String(m.librarySectionID));
  if (!sec?.uuid) throw new PlexError(502, "Couldn't find the title's library.");
  const title =
    m.type === 'episode' ? `${m.grandparentTitle} S${String(m.parentIndex).padStart(2, '0')}E${String(m.index).padStart(2, '0')}` : m.type === 'season' ? `${m.parentTitle} - ${m.title}` : String(m.title);
  const group = m.type === 'show' || m.type === 'season';
  await p.put(ctx?.queue ?? (await queueKey(p)), {
    'Item[type]': 42,
    'Item[title]': title,
    'Item[target]': '',
    'Item[targetTagID]': TARGETS[target],
    'Item[locationID]': -1,
    'Item[Location][uri]': `library://${sec.uuid}/item/${encodeURIComponent(`/library/metadata/${rk}`)}`,
    'Item[Policy][scope]': 'all',
    'Item[Policy][value]': '',
    'Item[Policy][unwatched]': group && unwatched ? 1 : 0,
  });
}

export function registerOptimizeRoutes(router: Router, admin: (res: Response) => Pms) {
  /** What's optimized or waiting for a title (and for the show/season it belongs to). */
  router.get('/optimize/:rk', async (req, res) => {
    const rk = String(req.params.rk);
    if (!/^\d+$/.test(rk)) throw new PlexError(400, 'Bad item');
    const p = admin(res);
    const m = (await p.get(`/library/metadata/${rk}`))?.MediaContainer?.Metadata?.[0];
    if (!m) throw new PlexError(404, 'Title not found');
    const related = new Set([rk, m.parentRatingKey, m.grandparentRatingKey].filter(Boolean).map(String));
    const key = await queueKey(p);
    const items: any[] = (await p.get(key))?.MediaContainer?.Item ?? [];
    const requests = [];
    for (const it of items) {
      const keys = keysOfUri(String(it.Location?.uri ?? ''));
      if (!keys.some((k) => related.has(k))) continue;
      // Per-title states: pending / processing / processed (with a reason when it failed).
      const sub: any[] = (await p.get(`${key}/${it.id}/items`).catch(() => null))?.MediaContainer?.Metadata ?? [];
      const mine = sub.filter((x) => related.has(String(x.ratingKey)) || m.type !== 'episode');
      const states = mine.map((x) => String(x.processingState ?? 'pending'));
      requests.push({
        id: String(it.id),
        target: String(it.target ?? it.title ?? ''),
        resolution: it.MediaSettings?.videoResolution as string | undefined,
        whole: !keys.includes(rk), // made for the whole show/season
        done: states.filter((s) => s === 'processed').length,
        total: states.length,
        failed: mine.filter((x) => x.processingState === 'error' || x.processingStateContext === 'failed').map((x) => String(x.processingStateContext ?? 'error')),
      });
    }
    res.json({ versions: optimizedOf(m), requests });
  });

  /** Ask Plex to optimize a movie/episode, or every (unwatched) episode of a season or show. */
  router.post('/optimize', async (req, res) => {
    const rk = String(req.body?.ratingKey ?? '');
    const target = String(req.body?.target ?? 'tv') as Target;
    if (!/^\d+$/.test(rk) || !(target in TARGETS)) throw new PlexError(400, 'Bad request');
    await requestOptimize(admin(res), rk, target, !!req.body?.unwatched);
    res.json({ ok: true });
  });

  /** The same for many titles at once, one request each. */
  router.post('/optimize/bulk', async (req, res) => {
    const target = String(req.body?.target ?? 'tv') as Target;
    const rks: string[] = (Array.isArray(req.body?.ratingKeys) ? req.body.ratingKeys : []).map(String).filter((k: string) => /^\d+$/.test(k));
    if (!rks.length || !(target in TARGETS)) throw new PlexError(400, 'Bad request');
    const p = admin(res);
    const ctx = { sections: await sectionsOf(p), queue: await queueKey(p) };
    const failed: string[] = [];
    for (const rk of rks) {
      try {
        await requestOptimize(p, rk, target, false, ctx);
      } catch (e) {
        failed.push(`${rk}: ${e instanceof Error ? e.message : e}`);
      }
    }
    res.json({ requested: rks.length - failed.length, failed });
  });

  /** Withdraw a request that hasn't finished (Plex stops working on it). */
  router.delete('/optimize/request/:id', async (req, res) => {
    const id = String(req.params.id);
    if (!/^\d+$/.test(id)) throw new PlexError(400, 'Bad request');
    const p = admin(res);
    await p.del(`${await queueKey(p)}/${id}`);
    res.json({ ok: true });
  });
}
