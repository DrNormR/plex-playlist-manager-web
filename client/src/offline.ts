/**
 * Copies kept inside this browser for watching without a connection: the MP4 lives in the
 * browser's private file storage (OPFS), its details in localStorage.
 */

export interface KeptCopy {
  id: string;
  acctId: string;
  ratingKey: string;
  title: string;
  displayTitle: string;
  type: string;
  grandparentTitle?: string;
  parentIndex?: number;
  index?: number;
  duration?: number;
  quality: string;
  size: number;
  savedAt: number;
  /** Small poster as a data: URL, so the list has pictures offline. */
  poster?: string;
  /** Where you got to (ms). */
  position?: number;
}

const LIST = 'ppm.offline';
const POS = 'ppm.offline.pos.';

/** Browsers only allow this on https (or localhost), and need writable files. */
export const canKeep = () =>
  window.isSecureContext && !!navigator.storage?.getDirectory && typeof (globalThis as any).FileSystemFileHandle?.prototype?.createWritable === 'function';

const dir = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('downloads', { create: true });

export function listKept(): KeptCopy[] {
  try {
    const list: KeptCopy[] = JSON.parse(localStorage.getItem(LIST) ?? '[]');
    return list.map((c) => ({ ...c, position: Number(localStorage.getItem(POS + c.id)) || c.position }));
  } catch {
    return [];
  }
}
const saveList = (list: KeptCopy[]) => localStorage.setItem(LIST, JSON.stringify(list));

export const rememberPosition = (id: string, ms: number) => localStorage.setItem(POS + id, String(Math.round(ms)));

/** A small JPEG of a poster, for the offline list. */
async function posterOf(url: string): Promise<string | undefined> {
  try {
    const blob = await (await fetch(url)).blob();
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas');
    c.height = 120;
    c.width = Math.round((bmp.width / bmp.height) * 120) || 80;
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.7);
  } catch {
    return undefined;
  }
}

/**
 * Download `url` into the browser. `onProgress` gets bytes so far and the total.
 * Asks the browser to keep the storage (so it isn't cleared when space runs low).
 */
export async function keep(
  meta: Omit<KeptCopy, 'size' | 'savedAt' | 'poster'>,
  url: string,
  posterUrl: string | undefined,
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal,
) {
  await navigator.storage.persist?.().catch(() => false);
  const r = await fetch(url, { signal, credentials: 'same-origin' });
  if (!r.ok || !r.body) throw new Error(`Download failed (${r.status})`);
  const total = Number(r.headers.get('content-length')) || 0;
  const est = await navigator.storage.estimate?.().catch(() => null);
  if (est?.quota && total && (est.quota - (est.usage ?? 0)) < total * 1.05) {
    throw new Error(`Not enough room in this browser: needs ${gb(total)}, has ${gb(est.quota - (est.usage ?? 0))} free.`);
  }
  const d = await dir();
  const fh = await d.getFileHandle(`${meta.id}.mp4`, { create: true });
  const w = await (fh as any).createWritable();
  let done = 0;
  try {
    const reader = r.body.getReader();
    for (;;) {
      const { done: end, value } = await reader.read();
      if (end) break;
      await w.write(value);
      done += value.byteLength;
      onProgress(done, total);
    }
    await w.close();
  } catch (e) {
    await w.abort?.().catch(() => {});
    await d.removeEntry(`${meta.id}.mp4`).catch(() => {});
    throw e;
  }
  const poster = posterUrl ? await posterOf(posterUrl) : undefined;
  saveList([...listKept().filter((c) => c.id !== meta.id), { ...meta, size: done, savedAt: Date.now(), poster }]);
}

/** An object URL for playing a kept copy (the file stays on disk; nothing is loaded into memory). */
export async function keptUrl(id: string) {
  const fh = await (await dir()).getFileHandle(`${id}.mp4`);
  return URL.createObjectURL(await fh.getFile());
}

export async function removeKept(id: string) {
  await (await dir()).removeEntry(`${id}.mp4`).catch(() => {});
  localStorage.removeItem(POS + id);
  saveList(listKept().filter((c) => c.id !== id));
}

export async function storageInfo() {
  const e = await navigator.storage?.estimate?.().catch(() => null);
  return e ? { used: e.usage ?? 0, free: Math.max(0, (e.quota ?? 0) - (e.usage ?? 0)) } : null;
}

export const gb = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);
