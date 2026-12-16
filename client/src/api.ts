import type { ProblemScan, BackupHistory, BackupInfo, BackupSnapshot, BackupSource, RestoreResult, OptimizeStatus, DownloadJob, DownloadQuality, CastTarget, PlayInfo, FolderPage, LibraryCompletion, RecentLibrary, StatsData, WatchedItem, AutoDateRule, DateOptions, DatePlan, Account, ArtKind, ArtOption, FullItem, MatchResult, WebImage, Collection, HomeUser, IndexedPlaylist, Item, ItemDetails, Library, LibraryPageResult, Playlist, SearchHub } from './types';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
  ) {
    super(message);
  }
}

let onLoginRequired: () => void = () => {};
export const setLoginHandler = (fn: () => void) => (onLoginRequired = fn);

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    if (data?.code === 'LOGIN') onLoginRequired();
    throw new ApiError(res.status, data?.error ?? `${res.status} ${res.statusText}`, data?.code);
  }
  return data as T;
}

const a = (acct: string) => `/api/a/${encodeURIComponent(acct)}`;

export const api = {
  session: () => call<{ authRequired: boolean; authenticated: boolean }>('GET', '/api/session'),
  login: (password: string) => call('POST', '/api/login', { password }),
  logout: () => call('POST', '/api/logout'),

  settings: () => call<{ serverUrl: string; reachable: boolean; lockedByEnv: boolean }>('GET', '/api/settings'),
  saveSettings: (serverUrl: string) => call<{ serverUrl: string }>('PUT', '/api/settings', { serverUrl }),

  accounts: () => call<Account[]>('GET', '/api/accounts'),
  startPin: () => call<{ id: string; authUrl: string }>('POST', '/api/auth/pin'),
  checkPin: (id: string) => call<{ done: boolean; account?: Account }>('GET', `/api/auth/pin/${id}`),
  addToken: (token: string, name: string) => call<Account>('POST', '/api/accounts/token', { token, name }),
  renameAccount: (id: string, name: string) => call<Account>('PATCH', `/api/accounts/${id}`, { name }),
  removeAccount: (id: string) => call('DELETE', `/api/accounts/${id}`),
  homeUsers: (id: string) => call<HomeUser[]>('GET', `/api/accounts/${id}/home-users`),
  addHomeUser: (id: string, uuid: string, pin?: string) => call<Account>('POST', `/api/accounts/${id}/home-users/${uuid}`, { pin }),

  playlists: (acct: string) => call<Playlist[]>('GET', `${a(acct)}/playlists`),
  playlist: (acct: string, id: string) => call<{ playlist: Playlist; items: Item[] }>('GET', `${a(acct)}/playlists/${id}`),
  createPlaylist: (acct: string, title: string, ratingKeys: string[], itemType: string) =>
    call<Playlist>('POST', `${a(acct)}/playlists`, { title, ratingKeys, itemType }),
  renamePlaylist: (acct: string, id: string, title: string) => call('PUT', `${a(acct)}/playlists/${id}`, { title }),
  deletePlaylist: (acct: string, id: string) => call('DELETE', `${a(acct)}/playlists/${id}`),
  backups: (acct: string) => call<BackupInfo>('GET', `${a(acct)}/backups`),
  backupNow: (acct: string) => call<{ date: string; takenAt: number; playlists: number }>('POST', `${a(acct)}/backups/now`, {}),
  backupDay: (acct: string, date: string) => call<BackupSnapshot>('GET', `${a(acct)}/backups/day/${date}`),
  backupHistory: (acct: string, rk: string, title: string) => call<BackupHistory>('GET', `${a(acct)}/backups/history/${rk}?title=${encodeURIComponent(title)}`),
  backupDeleted: (acct: string, id: string) => call<{ id: string; deletedAt: number; playlist: BackupSnapshot['playlists'][number] }>('GET', `${a(acct)}/backups/deleted/${id}`),
  restoreBackup: (acct: string, from: BackupSource, into: 'replace' | 'new', opts: { targetId?: string; title?: string }) =>
    call<RestoreResult>('POST', `${a(acct)}/backups/restore`, { from, into, ...opts }),
  addToPlaylist: (acct: string, id: string, ratingKeys: string[]) => call('POST', `${a(acct)}/playlists/${id}/items`, { ratingKeys }),
  removeFromPlaylist: (acct: string, id: string, playlistItemIDs: string[]) =>
    call('POST', `${a(acct)}/playlists/${id}/remove`, { playlistItemIDs }),
  applyPlaylist: (acct: string, id: string, remove: string[], order: string[]) =>
    call<{ removed: number; moves: number; items: Item[] }>('POST', `${a(acct)}/playlists/${id}/apply`, { remove, order }),
  playlistIndex: (acct: string) => call<IndexedPlaylist[]>('GET', `${a(acct)}/playlist-index`),

  libraries: (acct: string) => call<Library[]>('GET', `${a(acct)}/libraries`),
  collections: (acct: string, sec: string) => call<Collection[]>('GET', `${a(acct)}/libraries/${sec}/collections`),
  collection: (acct: string, id: string) => call<{ collection: Collection; items: Item[] }>('GET', `${a(acct)}/collections/${id}`),
  createCollection: (acct: string, sectionId: string, title: string, ratingKeys: string[], itemType: string) =>
    call<Collection>('POST', `${a(acct)}/collections`, { sectionId, title, ratingKeys, itemType }),
  renameCollection: (acct: string, id: string, title: string) => call('PUT', `${a(acct)}/collections/${id}`, { title }),
  deleteCollection: (acct: string, id: string) => call('DELETE', `${a(acct)}/collections/${id}`),
  addToCollection: (acct: string, id: string, ratingKeys: string[]) => call('POST', `${a(acct)}/collections/${id}/items`, { ratingKeys }),
  applyCollection: (acct: string, id: string, remove: string[], order: string[]) =>
    call<{ removed: number; moves: number; items: Item[] }>('POST', `${a(acct)}/collections/${id}/apply`, { remove, order }),

  search: (acct: string, q: string) => call<SearchHub[]>('GET', `${a(acct)}/search?q=${encodeURIComponent(q)}`),
  item: (acct: string, rk: string) => call<ItemDetails>('GET', `${a(acct)}/items/${rk}`),
  children: (acct: string, rk: string) => call<Item[]>('GET', `${a(acct)}/items/${rk}/children`),
  /** All episodes of a show/season (tracks of an artist/album), in order. */
  leaves: (acct: string, rk: string) => call<Item[]>('GET', `${a(acct)}/items/${rk}/leaves`),
  removeFromCollection: (acct: string, id: string, ratingKey: string) =>
    call('POST', `${a(acct)}/collections/${id}/apply`, { remove: [ratingKey], order: [] }),

  libraryItems: (acct: string, sec: string, params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') qs.set(k, String(v));
    return call<LibraryPageResult>('GET', `${a(acct)}/libraries/${sec}/items?${qs}`);
  },
  genres: (acct: string, sec: string) => call<{ key: string; title: string }[]>('GET', `${a(acct)}/libraries/${sec}/genres`),
  letters: (acct: string, sec: string) => call<{ key: string; title: string; size: number }[]>('GET', `${a(acct)}/libraries/${sec}/letters`),

  fullItem: (acct: string, rk: string) => call<FullItem>('GET', `${a(acct)}/items/${rk}/full`),
  editItem: (acct: string, rk: string, body: { fields?: Record<string, string>; locked?: Record<string, boolean>; tags?: Record<string, string[]> }) =>
    call<{ changed: number; item: FullItem }>('PUT', `${a(acct)}/items/${rk}/edit`, body),
  tagValues: (acct: string, sec: string, field: string, type?: string) =>
    call<string[]>('GET', `${a(acct)}/libraries/${sec}/tags/${field}${type ? `?type=${type}` : ''}`),
  matches: (acct: string, rk: string, title: string, year: string) =>
    call<MatchResult[]>('GET', `${a(acct)}/items/${rk}/matches?title=${encodeURIComponent(title)}&year=${encodeURIComponent(year)}`),
  applyMatch: (acct: string, rk: string, m: MatchResult) =>
    call<{ ok: boolean; ratingKey: string; merged: boolean; title?: string; year?: number }>('POST', `${a(acct)}/items/${rk}/match`, { guid: m.guid, name: m.name, year: m.year }),
  unmatch: (acct: string, rk: string) => call('POST', `${a(acct)}/items/${rk}/unmatch`),
  refreshItem: (acct: string, rk: string) => call('POST', `${a(acct)}/items/${rk}/refresh`),

  imageSearchStatus: () =>
    call<{ configured: boolean; lockedByEnv: boolean; plan?: string; searchesLeft?: number; perMonth?: number; error?: string }>('GET', '/api/image-search/status'),
  saveImageSearchKey: (key: string) => call<{ configured: boolean; plan?: string; searchesLeft?: number }>('PUT', '/api/image-search/key', { key }),
  removeImageSearchKey: () => call('DELETE', '/api/image-search/key'),
  imageSearch: (q: string, page = 0) =>
    call<{ results: WebImage[]; cached: boolean }>('GET', `/api/image-search?q=${encodeURIComponent(q)}&page=${page}`),

  optimizeStatus: (acct: string, rk: string) => call<OptimizeStatus>('GET', `${a(acct)}/optimize/${rk}`),
  optimize: (acct: string, rk: string, target: 'tv' | 'mobile' | 'original', unwatched = false) =>
    call('POST', `${a(acct)}/optimize`, { ratingKey: rk, target, unwatched }),
  cancelOptimize: (acct: string, id: string) => call('DELETE', `${a(acct)}/optimize/request/${id}`),
  optimizeMany: (acct: string, rks: string[], target: 'tv' | 'mobile' | 'original') =>
    call<{ requested: number; failed: string[] }>('POST', `${a(acct)}/optimize/bulk`, { ratingKeys: rks, target }),
  problemFiles: (acct: string) => call<ProblemScan>('GET', `${a(acct)}/problem-files`),
  rescanProblemFiles: (acct: string) => call('POST', `${a(acct)}/problem-files/scan`, {}),
  downloads: (acct: string) => call<DownloadJob[]>('GET', `${a(acct)}/downloads`),
  addDownloads: (acct: string, quality: DownloadQuality, items: (Partial<Item> & { mediaId?: string })[]) =>
    call<{ added: number }>('POST', `${a(acct)}/downloads`, { quality, items }),
  retryDownload: (acct: string, id: string) => call('POST', `${a(acct)}/downloads/${id}/retry`),
  deleteDownload: (acct: string, id: string) => call('DELETE', `${a(acct)}/downloads/${id}`),
  /** The finished MP4 (for playing or keeping); `save` makes the browser save it as a file. */
  downloadUrl: (acct: string, id: string, save = false) => `${a(acct)}/downloads/${id}/file${save ? '?save=1' : ''}`,
  playInfo: (acct: string, rk: string, transcode = false, media?: string) => {
    const q = new URLSearchParams();
    if (transcode) q.set('transcode', '1');
    if (media) q.set('media', media);
    return call<PlayInfo>('GET', `${a(acct)}/play/${rk}${q.size ? `?${q}` : ''}`);
  },
  timeline: (acct: string, rk: string, state: string, time: number, duration: number) =>
    call('POST', `${a(acct)}/play/${rk}/timeline`, { state, time, duration }),
  setStreams: (acct: string, partId: string, patch: { audioStreamID?: string; subtitleStreamID?: string }) =>
    call('POST', `${a(acct)}/play/streams`, { partId, ...patch }),
  playerLog: (acct: string, rk: string, event: string, detail: Record<string, unknown>) =>
    call('POST', `${a(acct)}/play/${rk}/log`, { event, detail }),
  stopPlayback: (acct: string, session: string) => call('POST', `${a(acct)}/play/stop`, { session }),
  castTargets: (acct: string) => call<CastTarget[]>('GET', `${a(acct)}/cast/targets`),
  cast: (acct: string, body: { target: string; ratingKey: string; playlistId?: string; offset: number }) =>
    call<{ ok: boolean; via: string }>('POST', `${a(acct)}/cast`, body),
  folder: (acct: string, sec: string, parent?: string) =>
    call<FolderPage>('GET', `${a(acct)}/libraries/${sec}/folder${parent ? `?parent=${parent}` : ''}`),
  folderAll: (acct: string, sec: string, parent?: string) =>
    call<{ items: Item[]; truncated: boolean; folders: number }>('GET', `${a(acct)}/libraries/${sec}/folder/all${parent ? `?parent=${parent}` : ''}`),
  recentContinue: (acct: string) => call<Item[]>('GET', `${a(acct)}/recent/continue`),
  recentWatched: (acct: string, size = 60) => call<WatchedItem[]>('GET', `${a(acct)}/recent/watched?size=${size}`),
  recentAdded: (acct: string, size = 16) => call<RecentLibrary[]>('GET', `${a(acct)}/recent/added?size=${size}`),
  stats: (acct: string, refresh = false) => call<StatsData>('GET', `${a(acct)}/stats${refresh ? '?refresh=1' : ''}`),
  libraryCompletion: (acct: string) => call<LibraryCompletion[]>('GET', `${a(acct)}/stats/libraries`),
  dateScan: (acct: string, sec: string, o: DateOptions) =>
    call<{ library: { key: string; title: string; type: string }; items: DatePlan[]; auto: AutoDateRule | null }>(
      'GET',
      `${a(acct)}/libraries/${sec}/date-scan?yearOnly=${o.yearOnly}&setTitle=${o.setTitle ? 1 : 0}`,
    ),
  dateApply: (acct: string, sec: string, items: Pick<DatePlan, 'ratingKey' | 'set'>[]) =>
    call<{ changed: number; failed: { ratingKey: string; error: string }[] }>('POST', `${a(acct)}/libraries/${sec}/date-apply`, { items }),
  dateAuto: (acct: string, sec: string, enabled: boolean, o: DateOptions) =>
    call<AutoDateRule | null>('PUT', `${a(acct)}/libraries/${sec}/date-auto`, { enabled, ...o }),
  dateAutoRun: (acct: string, sec: string) => call<AutoDateRule>('POST', `${a(acct)}/libraries/${sec}/date-auto/run`),
  setWatched: (acct: string, ratingKeys: string[], watched: boolean) =>
    call<{ ok: boolean; count: number }>('POST', `${a(acct)}/watched`, { ratingKeys, watched }),
  episodesFor: (acct: string, items: { ratingKey: string; type: string }[], which: 'first' | 'next') =>
    call<Record<string, { ratingKey: string; title: string } | null>>('POST', `${a(acct)}/items/episodes`, { items, which }),

  artOptions: (acct: string, rk: string, kind: ArtKind) => call<ArtOption[]>('GET', `${a(acct)}/art/${rk}/${kind}`),
  selectArt: (acct: string, rk: string, kind: ArtKind, url: string) => call('POST', `${a(acct)}/art/${rk}/${kind}/select`, { url }),
  artFromUrl: (acct: string, rk: string, kind: ArtKind, url: string) => call('POST', `${a(acct)}/art/${rk}/${kind}/url`, { url }),
  async uploadArt(acct: string, rk: string, kind: ArtKind, file: File) {
    const res = await fetch(`${a(acct)}/art/${rk}/${kind}/upload`, {
      method: 'POST',
      headers: { 'Content-Type': file.type },
      body: file,
      credentials: 'same-origin',
    });
    if (!res.ok) {
      const data = await res.json().catch(() => undefined);
      if (data?.code === 'LOGIN') onLoginRequired();
      throw new ApiError(res.status, data?.error ?? `${res.status} ${res.statusText}`, data?.code);
    }
  },
};

export const thumbUrl = (acct: string, path: string | undefined, w = 60, h = 90) =>
  !path ? undefined : /^https?:\/\//i.test(path) ? path : `${a(acct)}/thumb?path=${encodeURIComponent(path)}&w=${w}&h=${h}`;

export function errMsg(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
