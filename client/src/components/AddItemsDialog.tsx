import { useState } from 'react';
import type { Item } from '../types';
import { Modal } from './Modal';
import { Thumb } from './Thumb';
import { useSearch } from './useSearch';
import { TYPE_LABEL, plural } from '../util';

/** Plex keeps video, music and photo playlists apart. */
export const playlistKind = (type: string) =>
  ['track', 'album', 'artist'].includes(type) ? 'music' : type === 'photo' ? 'photos' : 'video';

/**
 * Search the library and add the picked titles to the open playlist/collection.
 * With `create`, it makes a new playlist instead: a name plus the first titles
 * (Plex can't make an empty playlist).
 */
export function AddItemsDialog({ acctId, title, existing, onAdd, onClose, create }: {
  acctId: string;
  title: string;
  existing: Set<string>;
  onAdd: (items: Item[], name: string) => Promise<boolean>;
  onClose: () => void;
  create?: boolean;
}) {
  const [name, setName] = useState('');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Map<string, Item>>(new Map());
  const { hubs, loading, error } = useSearch(acctId, q);

  const toggle = (i: Item) =>
    setPicked((p) => {
      const n = new Map(p);
      if (n.has(i.ratingKey)) n.delete(i.ratingKey);
      else n.set(i.ratingKey, i);
      return n;
    });

  const kinds = new Set([...picked.values()].map((i) => playlistKind(i.type)));
  const mixed = create && kinds.size > 1;
  const blocked = !picked.size || (create && (!name.trim() || mixed));

  return (
    <Modal
      wide
      title={create ? 'New playlist' : `Add to “${title}”`}
      onClose={onClose}
      footer={
        <>
          <span className="muted small grow">
            {mixed
              ? 'A playlist holds only video, only music or only photos. Untick the others.'
              : picked.size
                ? `${plural(picked.size, 'title')} picked. Shows and seasons add all their episodes.`
                : create
                  ? 'Name it, then search and tick the first titles. Plex needs at least one.'
                  : 'Search, then tick titles to add.'}
          </span>
          <button onClick={onClose}>Close</button>
          <button
            className="primary"
            disabled={blocked}
            onClick={async () => {
              if (await onAdd([...picked.values()], name.trim())) setPicked(new Map());
            }}
          >
            {create ? `Create with ${picked.size ? plural(picked.size, 'title') : 'titles'}` : `Add ${picked.size || ''}`}
          </button>
        </>
      }
    >
      {create && (
        <label className="new-name">
          <span>Name</span>
          <input autoFocus className="grow" value={name} onChange={(e) => setName(e.target.value)} placeholder="Name for the new playlist" />
        </label>
      )}
      <input autoFocus={!create} className="search-input" placeholder="Search movies, shows, episodes, music…" value={q} onChange={(e) => setQ(e.target.value)} />
      {error && <div className="banner error">{error}</div>}
      {loading && <div className="muted">Searching…</div>}
      <div className="results">
        {hubs.filter((h) => h.type !== 'collection' && h.type !== 'playlist').map((h) => (
          <section key={h.type}>
            <h3>{h.title}</h3>
            {h.items.map((i) => (
              <label key={i.ratingKey} className={`result ${picked.has(i.ratingKey) ? 'on' : ''}`}>
                <input type="checkbox" checked={picked.has(i.ratingKey)} onChange={() => toggle(i)} />
                <Thumb acct={acctId} path={i.thumb} w={28} h={42} square={i.type === 'track' || i.type === 'album' || i.type === 'artist'} />
                <span className="grow">
                  {i.displayTitle} {i.year ? <span className="muted">({i.year})</span> : null}
                </span>
                {existing.has(i.ratingKey) && <span className="tag">already in list</span>}
                <span className="muted small">{TYPE_LABEL[i.type] ?? i.type}{i.library ? ` · ${i.library}` : ''}</span>
              </label>
            ))}
          </section>
        ))}
        {!loading && q.trim().length >= 2 && !hubs.length && !error && <div className="muted">No matches.</div>}
      </div>
    </Modal>
  );
}
