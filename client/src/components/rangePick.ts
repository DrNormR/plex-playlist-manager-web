import { useRef } from 'react';
import type { Item } from '../types';

export type Picked = Map<string, Item>;
export interface Anchor {
  key: string;
  /** Whether the anchor ended up ticked: a Shift-click range takes the same state. */
  on: boolean;
}

/**
 * Tick a title, or with Shift a whole range: from the last title ticked or unticked (the
 * anchor) to this one, all set like the anchor, as in a file manager. Collections can't be
 * ticked, so they're skipped. Pure, so it can be tested.
 */
export function pickRange(list: Item[], picked: Picked, anchor: Anchor | null, target: Item, shift: boolean): { picked: Picked; anchor: Anchor } {
  const n = new Map(picked);
  const from = anchor ? list.findIndex((x) => x.ratingKey === anchor.key) : -1;
  const to = list.findIndex((x) => x.ratingKey === target.ratingKey);
  if (shift && anchor && from >= 0 && to >= 0) {
    const [a, b] = from < to ? [from, to] : [to, from];
    for (const x of list.slice(a, b + 1)) {
      if (x.type === 'collection') continue;
      if (anchor.on) n.set(x.ratingKey, x);
      else n.delete(x.ratingKey);
    }
    return { picked: n, anchor };
  }
  const on = !n.has(target.ratingKey);
  if (on) n.set(target.ratingKey, target);
  else n.delete(target.ratingKey);
  return { picked: n, anchor: { key: target.ratingKey, on } };
}

/** `pick(list, item, shift)`: tick or untick, Shift for a range. */
export function useRangePick(picked: Picked, setPicked: (p: Picked) => void) {
  const anchor = useRef<Anchor | null>(null);
  return (list: Item[], item: Item, shift: boolean) => {
    const r = pickRange(list, picked, anchor.current, item, shift);
    anchor.current = r.anchor;
    setPicked(r.picked);
  };
}

/**
 * Click on a result row: Shift ticks a range, Ctrl/⌘ ticks or unticks it, a plain click opens it
 * in the side panel.
 */
export function rowClick(e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }, pick: (shift: boolean) => void, open: () => void) {
  if (e.shiftKey) pick(true);
  else if (e.ctrlKey || e.metaKey) pick(false);
  else open();
}
