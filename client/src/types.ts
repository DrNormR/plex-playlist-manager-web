export interface Account {
  id: string;
  name: string;
  kind: 'owner' | 'home' | 'token';
  thumb?: string;
  parentId?: string;
  /** Owns the Plex server: can edit metadata, artwork and collections. */
  admin: boolean;
}

export interface Item {
  ratingKey: string;
  /** A downloaded copy to play instead of asking Plex (object URL of a browser copy, or a server download). */
  localUrl?: string;
  /** Id of the browser copy, so the player can remember where you were. */
  localId?: string;
  playlistItemID?: string;
  title: string;
  displayTitle: string;
  type: string;
  year?: number;
  library?: string;
  thumb?: string;
  duration?: number;
  viewCount?: number;
  addedAt?: number;
  originallyAvailableAt?: string;
  grandparentTitle?: string;
  parentTitle?: string;
  parentIndex?: number;
  index?: number;
  leafCount?: number;
  viewedLeafCount?: number;
  childCount?: number;
  rating?: number;
  art?: string;
  librarySectionID?: string;
  grandparentKey?: string;
  parentKey?: string;
  /** Milliseconds into the item, when partly watched. */
  viewOffset?: number;
  lastViewedAt?: number;
}

export interface CastTarget {
  id: string;
  name: string;
  product: string;
  platform: string;
  online: boolean;
  lastSeenAt?: string;
}

export interface PlayInfo {
  mode: 'direct' | 'hls';
  url: string;
  session: string;
  duration?: number;
  viewOffset: number;
  title?: string;
  container?: string;
  videoCodec?: string;
  audioCodec?: string;
  partId: string;
  /** The version being played. */
  mediaId: string;
  versions: MediaVersion[];
  audio: { id: string; title: string; language?: string; codec?: string; selected: boolean; isDefault: boolean }[];
  subtitles: { id: string; title: string; language?: string; codec: string; forced: boolean; external: boolean; text: boolean; selected: boolean }[];
  /** URL of a WebVTT file for a selected separate subtitle file (direct play). */
  sidecar?: string;
  /** Subtitle stream Plex is drawing into the picture. */
  burnedSubtitle?: string;
  /** Frames per second, for frame stepping. */
  fps?: number;
  chapters: { index: number; title: string; start: number; end?: number; thumb?: string }[];
  /** Plex's seek-bar thumbnails for this file: add a time in ms. */
  previewThumbs?: string;
}

export interface MediaVersion {
  id: string;
  index: number;
  fileName: string;
  file: string;
  parts: number;
  duration?: number;
  size?: number;
  container?: string;
  videoCodec?: string;
  videoResolution?: string;
  width?: number;
  height?: number;
  videoFrameRate?: string;
  audioCodec?: string;
  audioChannels?: number;
  bitrate?: number;
  edition?: string;
  title?: string;
}

export interface FolderPage {
  folders: { id: string; title: string }[];
  items: Item[];
}

export interface WatchedItem extends Item {
  viewedAt: number;
  deleted?: boolean;
}

export interface RecentLibrary {
  key: string;
  title: string;
  type: string;
  items: Item[];
  error?: string;
}

export interface StatsData {
  generatedAt: number;
  accounts: { id: number; name: string }[];
  libraries: { key: string; title: string; type: string }[];
  devices: { id: number; name: string }[];
  titles: { key: string; title: string; type: string; thumb?: string; lib: number }[];
  /** [viewedAt, title idx, account idx, minutes, library idx, device idx, estimated] */
  plays: [number, number, number, number, number, number, number][];
  unknownDuration: number;
}

export interface LibraryCompletion {
  key: string;
  title: string;
  type: string;
  unit: string;
  total: number;
  watched: number;
}

export interface Playlist {
  ratingKey: string;
  title: string;
  playlistType: string;
  smart: boolean;
  leafCount: number;
  duration?: number;
  thumb?: string;
  updatedAt?: number;
  addedAt?: number;
  lastViewedAt?: number;
}

export interface Collection {
  ratingKey: string;
  title: string;
  smart: boolean;
  leafCount: number;
  thumb?: string;
  subtype?: string;
  collectionSort?: string;
  librarySectionID?: string;
  updatedAt?: number;
}

export interface Library {
  key: string;
  title: string;
  type: string;
}

export interface IndexedPlaylist extends Playlist {
  entries: { rk: string; pid: string; gk?: string; pk?: string }[];
}

export interface SearchHub {
  type: string;
  title: string;
  items: Item[];
}

export interface HomeUser {
  id: number;
  uuid: string;
  title: string;
  thumb?: string;
  admin: boolean;
  restricted: boolean;
  protected: boolean;
  addedAs?: string;
}

export interface ItemDetails extends Item {
  summary?: string;
  /** How many versions (files) the title has. */
  versionCount?: number;
  collections: string[];
  librarySectionID: string;
}

export interface LibraryPageResult {
  total: number;
  start: number;
  items: Item[];
}

export interface ArtOption {
  key: string;
  thumb?: string;
  selected: boolean;
  provider?: string;
}

export type ArtKind = 'poster' | 'art';

export interface MediaStream {
  streamType: number;
  codec?: string;
  displayTitle?: string;
  language?: string;
  selected: boolean;
}

export interface MediaPart {
  file?: string;
  size?: number;
  container?: string;
  duration?: number;
  exists?: boolean;
  accessible?: boolean;
  streams: MediaStream[];
}

export interface MediaInfo {
  id: string;
  videoResolution?: string;
  width?: number;
  height?: number;
  videoCodec?: string;
  videoFrameRate?: string;
  audioCodec?: string;
  audioChannels?: number;
  container?: string;
  bitrate?: number;
  duration?: number;
  editionTitle?: string;
  parts: MediaPart[];
}

export interface FullItem extends Item {
  librarySectionID: string;
  fields: Record<string, string>;
  tags: Record<string, string[]>;
  locked: string[];
  guid?: string;
  guids: string[];
  updatedAt?: number;
  lastViewedAt?: number;
  locations: string[];
  /** Title and year guessed from the file or folder name. */
  fromName?: { name: string; title: string; year?: number };
  media: MediaInfo[];
}

export interface DateOptions {
  yearOnly: 'jan1' | 'keep';
  setTitle: boolean;
}

export interface DatePlan {
  ratingKey: string;
  title: string;
  show?: string;
  file?: string;
  year?: number;
  date?: string;
  addedAt?: number;
  parsed: { year: number; date?: string } | null;
  set: { year?: string; originallyAvailableAt?: string; title?: string };
}

export interface AutoDateRule extends DateOptions {
  acctId: string;
  sec: string;
  library: string;
  since: number;
  lastRun?: string;
  lastChanged?: number;
  totalChanged?: number;
  lastError?: string;
}

export interface MatchResult {
  guid: string;
  name: string;
  year?: number;
  score?: number;
  thumb?: string;
  summary?: string;
  matched: boolean;
}

export interface WebImage {
  thumbnail: string;
  original: string;
  width?: number;
  height?: number;
  title?: string;
  source?: string;
  link?: string;
}

export type DownloadQuality = '1080' | '720' | '480';
export interface DownloadJob {
  id: string;
  ratingKey: string;
  quality: DownloadQuality;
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
  progress: number;
  startedAt?: number;
  progressAtStart?: number;
  error?: string;
  size?: number;
  createdAt: number;
  readyAt?: number;
  fileName: string;
}

export interface OptimizeStatus {
  /** Optimized copies the title already has. */
  versions: { id: string; title: string; resolution?: string }[];
  /** Requests in Plex's Background Processing list for it (or its show/season). */
  requests: { id: string; target: string; resolution?: string; whole: boolean; done: number; total: number; failed: string[] }[];
}

// ---- playlist backups
export interface BackupEntry { rk: string; t: string; ty: string; y?: number; guid?: string }
export interface BackupPlaylist { ratingKey: string; title: string; playlistType: string; smart: boolean; entries: BackupEntry[] }
export interface BackupSnapshot { acctId: string; acctName: string; takenAt: number; playlists: BackupPlaylist[] }
export interface BackupDeleted { id: string; deletedAt: number; title: string; ratingKey: string; smart: boolean; count: number }
export interface BackupInfo {
  days: { date: string; takenAt: number; playlists: number; items: number; broken?: boolean }[];
  deleted: BackupDeleted[];
  keepDays: number;
  keepDeletedDays: number;
  running: boolean;
  lastOk?: number;
  lastError?: string;
}
export interface BackupHistory {
  versions: { date: string; takenAt: number; playlist: BackupPlaylist }[];
  deleted: { id: string; deletedAt: number; playlist: BackupPlaylist }[];
}
export type BackupSource = { date: string; ratingKey: string } | { deletedId: string };
export interface RestoreResult { ratingKey: string; title?: string; added: number; removed: number; count: number; missing: string[] }

// ---- problem files
export interface ProblemTitle {
  rk: string; type: 'movie' | 'episode'; title: string; year?: number; library: string; sectionId: string;
  show?: string; showKey?: string; seasonKey?: string; season?: number; episode?: number;
  res: string; tenBit: boolean; duration?: number; watched: boolean; optimized: boolean;
}
export interface ProblemScan {
  scannedAt: number;
  items: ProblemTitle[];
  libraries: { id: string; title: string; type: string }[];
  queued: string[];
  scanning: boolean;
  progress: string;
  error?: string;
}
