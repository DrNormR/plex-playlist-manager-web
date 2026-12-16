import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { Request, Response, Router } from 'express';
import type { Account, Config } from './config.js';
import { Pms, PlexError, normItem, normPlaylist } from './plex.js';
import { planMoves } from './reorder.js';

// Playlist backups: once a day, a copy of every account's playlists (titles and the order of
// their items), kept for KEEP_DAYS; and a copy of any playlist deleted through the app, taken
// just before it goes. Restoring puts a copy back as it was, or makes a new playlist from it.

const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
const DIR = path.join(DATA_DIR, 'backups');
const KEEP_DAYS = Number(process.env.BACKUP_KEEP_DAYS) || 30;
const KEEP_DELETED_DAYS = 90;

/** One playlist entry, with enough to show it and to find the title again if Plex renumbers it. */
export interface BackupEntry {
  rk: string;
  /** Display title. */
  t: string;
  ty: string;
  y?: number;
  guid?: string;
}
export interface BackupPlaylist {
  ratingKey: string;
  title: string;
  playlistType: string;
  smart: boolean;
  /** Not kept for smart playlists: Plex fills them from their rules. */
  entries: BackupEntry[];
}
export interface Snapshot {
  acctId: string;
  acctName: string;
  takenAt: number;
  playlists: BackupPlaylist[];
}
export interface DeletedSave {
  id: string;
  deletedAt: number;
  playlist: BackupPlaylist;
}

const acctDir = (acctId: string) => path.join(DIR, acctId.replace(/[^\w-]/g, '_'));
const dayFile = (acctId: string, day: string) => path.join(acctDir(acctId), `${day}.json.gz`);
const deletedDir = (acctId: string) => path.join(acctDir(acctId), 'deleted');
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
/** Today's date where the server is, YYYY-MM-DD. */
export const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

function writeGz(file: string, data: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, zlib.gzipSync(JSON.stringify(data)));
  fs.renameSync(tmp, file);
}
const readGz = <T>(file: string): T => JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));

function listDays(acctId: string) {
  try {
    return fs.readdirSync(acctDir(acctId)).filter((f) => f.endsWith('.json.gz')).map((f) => f.slice(0, 10)).filter(isDay).sort().reverse();
  } catch {
    return [];
  }
}
function listDeleted(acctId: string): DeletedSave[] {
  try {
    return fs.readdirSync(deletedDir(acctId))
      .filter((f) => f.endsWith('.json.gz'))
      .map((f) => readGz<DeletedSave>(path.join(deletedDir(acctId), f)))
      .sort((a, b) => b.deletedAt - a.deletedAt);
  } catch {
    return [];
  }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

const toEntry = (m: any): BackupEntry => {
  const i = normItem(m);
  return { rk: i.ratingKey, t: i.displayTitle, ty: i.type, y: i.year, guid: m.guid || undefined };
};

/** Read one playlist as it is now. */
export async function readPlaylist(p: Pms, id: string): Promise<BackupPlaylist> {
  const meta = await p.get(`/playlists/${id}`);
  const pl = meta?.MediaContainer?.Metadata?.[0];
  if (!pl) throw new PlexError(404, 'Playlist not found');
  const n = normPlaylist(pl);
  const entries = n.smart ? [] : (await p.getAll(`/playlists/${id}/items`)).items.map(toEntry);
  return { ratingKey: n.ratingKey, title: n.title, playlistType: n.playlistType, smart: n.smart, entries };
}

export async function takeSnapshot(p: Pms, acct: Account): Promise<Snapshot> {
  const j = await p.get('/playlists');
  const lists = (j?.MediaContainer?.Metadata ?? []).map(normPlaylist);
  const playlists = await mapLimit(lists, 4, async (pl: ReturnType<typeof normPlaylist>): Promise<BackupPlaylist> => ({
    ratingKey: pl.ratingKey,
    title: pl.title,
    playlistType: pl.playlistType,
    smart: pl.smart,
    entries: pl.smart ? [] : (await p.getAll(`/playlists/${pl.ratingKey}/items`)).items.map(toEntry),
  }));
  const snap: Snapshot = { acctId: acct.id, acctName: acct.name, takenAt: Date.now(), playlists };
  writeGz(dayFile(acct.id, today()), snap);
  prune(acct.id);
  return snap;
}

/** Keep the newest KEEP_DAYS daily copies and KEEP_DELETED_DAYS of deleted ones. */
function prune(acctId: string) {
  for (const d of listDays(acctId).slice(KEEP_DAYS)) fs.rmSync(dayFile(acctId, d), { force: true });
  const cutoff = Date.now() - KEEP_DELETED_DAYS * 86_400_000;
  for (const s of listDeleted(acctId)) if (s.deletedAt < cutoff) fs.rmSync(path.join(deletedDir(acctId), `${s.id}.json.gz`), { force: true });
}

/** Save a playlist just before the app deletes it. */
export async function saveBeforeDelete(p: Pms, acctId: string, id: string) {
  const playlist = await readPlaylist(p, id);
  const deletedAt = Date.now();
  const save: DeletedSave = { id: `${deletedAt}-${id}`, deletedAt, playlist };
  writeGz(path.join(deletedDir(acctId), `${save.id}.json.gz`), save);
}

// ---------------------------------------------------------------- daily run

interface RunStatus { lastOk?: number; lastError?: string; lastTry?: number }
const status = new Map<string, RunStatus>();
let running = false;

/** Take today's copy for every account that doesn't have one yet; check once an hour. */
export function startBackups(cfg: Config, pmsFor: (a: Account) => Pms | undefined) {
  const tick = async () => {
    if (running || process.env.BACKUPS === 'off') return;
    running = true;
    try {
      for (const a of cfg.accounts) {
        if (listDays(a.id)[0] === today()) continue;
        const p = pmsFor(a);
        if (!p) continue;
        const st: RunStatus = { ...status.get(a.id), lastTry: Date.now() };
        try {
          const s = await takeSnapshot(p, a);
          st.lastOk = s.takenAt;
          st.lastError = undefined;
          console.log(`backup: ${a.name}: ${s.playlists.length} playlists`);
        } catch (e) {
          st.lastError = e instanceof Error ? e.message : String(e);
          console.error(`backup: ${a.name} failed: ${st.lastError}`);
        }
        status.set(a.id, st);
      }
    } finally {
      running = false;
    }
  };
  setTimeout(tick, 90_000);
  setInterval(tick, 60 * 60_000);
}

// ---------------------------------------------------------------- restoring

/** Which entries Plex still has: by ratingKey, else by guid (Plex renumbers re-added files). */
async function resolveEntries(p: Pms, entries: BackupEntry[]) {
  const found = new Set<string>();
  const uniq = [...new Set(entries.map((e) => e.rk))];
  for (let i = 0; i < uniq.length; i += 100) {
    const chunk = uniq.slice(i, i + 100);
    try {
      const j = await p.get(`/library/metadata/${chunk.join(',')}`);
      for (const m of j?.MediaContainer?.Metadata ?? []) found.add(String(m.ratingKey));
    } catch (e) {
      // A batch with a missing key can fail as a whole: check those one by one.
      if (!(e instanceof PlexError) || e.status !== 404) throw e;
      for (const rk of chunk) {
        try {
          const j = await p.get(`/library/metadata/${rk}`);
          if (j?.MediaContainer?.Metadata?.length) found.add(rk);
        } catch {
          /* gone */
        }
      }
    }
  }
  const byGuid = new Map<string, string>();
  for (const e of entries) {
    if (found.has(e.rk) || !e.guid || byGuid.has(e.guid)) continue;
    try {
      const j = await p.get('/library/all', { guid: e.guid });
      const m = (j?.MediaContainer?.Metadata ?? []).find((x: any) => x.guid === e.guid);
      if (m) byGuid.set(e.guid, String(m.ratingKey));
    } catch {
      /* not findable */
    }
  }
  const keys: string[] = [];
  const missing: BackupEntry[] = [];
  for (const e of entries) {
    const k = found.has(e.rk) ? e.rk : e.guid ? byGuid.get(e.guid) : undefined;
    if (k) keys.push(k);
    else missing.push(e);
  }
  return { keys, missing };
}

/**
 * The playlist item IDs to keep, in order, and the ones to take out, to make a playlist hold
 * `keys` in that order. Pure, for testing: `items` is the playlist now, [ratingKey, itemID].
 */
export function matchItems(items: [string, string][], keys: string[]) {
  const free = new Map<string, string[]>();
  for (const [rk, pid] of items) free.set(rk, [...(free.get(rk) ?? []), pid]);
  const order: string[] = [];
  const toAdd: string[] = [];
  for (const k of keys) {
    const pid = free.get(k)?.shift();
    if (pid) order.push(pid);
    else toAdd.push(k);
  }
  const remove = [...free.values()].flat();
  return { order, remove, toAdd };
}

/** Make playlist `id` hold exactly `keys`, in that order. */
async function setContents(p: Pms, id: string, keys: string[]) {
  const read = async () => (await p.getAll(`/playlists/${id}/items`)).items.map((m: any): [string, string] => [String(m.ratingKey), String(m.playlistItemID)]);
  let now = await read();
  const first = matchItems(now, keys);
  for (let i = 0; i < first.toAdd.length; i += 100) {
    await p.put(`/playlists/${id}/items`, { uri: await p.libraryUri(first.toAdd.slice(i, i + 100)) });
  }
  if (first.toAdd.length) now = await read();
  const { order, remove } = matchItems(now, keys);
  for (const pid of remove) await p.del(`/playlists/${id}/items/${pid}`);
  const removed = new Set(remove);
  const remaining = now.map(([, pid]) => pid).filter((pid) => !removed.has(pid));
  for (const m of planMoves(remaining, order)) await p.put(`/playlists/${id}/items/${m.id}/move`, { after: m.after ?? undefined });
  return { added: first.toAdd.length, removed: remove.length };
}

async function createPlaylist(p: Pms, title: string, playlistType: string, keys: string[]) {
  const j = await p.post('/playlists', { type: playlistType || 'video', title, smart: 0, uri: await p.libraryUri(keys.slice(0, 100)) });
  const created = j?.MediaContainer?.Metadata?.[0];
  if (!created) throw new PlexError(502, 'Plex did not return the new playlist');
  const id = String(created.ratingKey);
  await setContents(p, id, keys); // adds the rest and puts them in order
  return normPlaylist(created);
}

// ---------------------------------------------------------------- routes

export function registerBackupRoutes(router: Router, pms: (res: Response) => Pms, account: (req: Request) => Account) {
  router.get('/backups', (req, res) => {
    const a = account(req);
    const days = listDays(a.id).map((date) => {
      try {
        const s = readGz<Snapshot>(dayFile(a.id, date));
        return { date, takenAt: s.takenAt, playlists: s.playlists.length, items: s.playlists.reduce((n, x) => n + x.entries.length, 0) };
      } catch {
        return { date, takenAt: 0, playlists: 0, items: 0, broken: true };
      }
    });
    const deleted = listDeleted(a.id).map((s) => ({ id: s.id, deletedAt: s.deletedAt, title: s.playlist.title, ratingKey: s.playlist.ratingKey, smart: s.playlist.smart, count: s.playlist.entries.length }));
    res.json({ days, deleted, keepDays: KEEP_DAYS, keepDeletedDays: KEEP_DELETED_DAYS, running, ...status.get(a.id) });
  });

  router.post('/backups/now', async (req, res) => {
    const a = account(req);
    const s = await takeSnapshot(pms(res), a);
    status.set(a.id, { lastOk: s.takenAt, lastTry: s.takenAt });
    res.json({ date: today(), takenAt: s.takenAt, playlists: s.playlists.length });
  });

  router.get('/backups/day/:date', (req, res) => {
    const a = account(req);
    if (!isDay(req.params.date) || !fs.existsSync(dayFile(a.id, req.params.date))) throw new PlexError(404, 'No copy from that day');
    res.json(readGz<Snapshot>(dayFile(a.id, req.params.date)));
  });

  /** Every copy of one playlist: by ratingKey, or by title for one restored under a new key. */
  router.get('/backups/history/:rk', (req, res) => {
    const a = account(req);
    const rk = req.params.rk;
    const title = String(req.query.title ?? '');
    const versions: { date: string; takenAt: number; playlist: BackupPlaylist }[] = [];
    for (const date of listDays(a.id)) {
      try {
        const s = readGz<Snapshot>(dayFile(a.id, date));
        const pl = s.playlists.find((x) => x.ratingKey === rk) ?? (title ? s.playlists.find((x) => x.title === title) : undefined);
        if (pl) versions.push({ date, takenAt: s.takenAt, playlist: pl });
      } catch {
        /* skip a damaged file */
      }
    }
    const deleted = listDeleted(a.id).filter((s) => s.playlist.ratingKey === rk || (title && s.playlist.title === title));
    res.json({ versions, deleted });
  });

  router.get('/backups/deleted/:id', (req, res) => {
    const a = account(req);
    const s = listDeleted(a.id).find((x) => x.id === req.params.id);
    if (!s) throw new PlexError(404, 'That saved playlist is gone');
    res.json(s);
  });

  /**
   * Restore a copy: `from` is { date, ratingKey } or { deletedId }. `into` is 'replace' (make
   * playlist `targetId` match the copy) or 'new' (a new playlist called `title`).
   */
  router.post('/backups/restore', async (req, res) => {
    const a = account(req);
    const p = pms(res);
    const from = req.body?.from ?? {};
    let pl: BackupPlaylist | undefined;
    if (from.deletedId) pl = listDeleted(a.id).find((x) => x.id === String(from.deletedId))?.playlist;
    else if (isDay(String(from.date)) && fs.existsSync(dayFile(a.id, from.date))) {
      pl = readGz<Snapshot>(dayFile(a.id, from.date)).playlists.find((x) => x.ratingKey === String(from.ratingKey));
    }
    if (!pl) throw new PlexError(404, 'That copy was not found');
    if (pl.smart) throw new PlexError(400, 'Smart playlists are rebuilt by Plex from their rules, so there is nothing to restore.');
    const { keys, missing } = await resolveEntries(p, pl.entries);
    const gone = missing.map((m) => m.t);
    if (req.body?.into === 'replace') {
      const id = String(req.body?.targetId ?? '');
      if (!id) throw new PlexError(400, 'Which playlist to replace?');
      // Keep a copy of what's there now, so the restore itself can be undone.
      try {
        const now = await readPlaylist(p, id);
        const at = Date.now();
        const save: DeletedSave = { id: `${at}-${id}`, deletedAt: at, playlist: { ...now, title: `${now.title} (before restore)` } };
        writeGz(path.join(deletedDir(a.id), `${save.id}.json.gz`), save);
      } catch (e) {
        throw new PlexError(500, `Couldn't save the playlist as it is now, so nothing was changed: ${e instanceof Error ? e.message : e}`);
      }
      const r = await setContents(p, id, keys);
      return void res.json({ ratingKey: id, ...r, count: keys.length, missing: gone });
    }
    const title = String(req.body?.title ?? '').trim() || pl.title;
    if (!keys.length) throw new PlexError(400, 'None of the titles in that copy are in Plex any more.');
    const made = await createPlaylist(p, title, pl.playlistType, keys);
    res.json({ ratingKey: made.ratingKey, title, added: keys.length, removed: 0, count: keys.length, missing: gone });
  });
}
