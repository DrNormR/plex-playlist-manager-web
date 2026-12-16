/**
 * How a saved copy of a playlist differs from the playlist now, by ratingKey (a title can be in
 * a playlist more than once). `back`: indexes into the copy of entries the playlist no longer
 * has; `extra`: indexes into `now` of entries the copy didn't have; `reordered`: same titles,
 * different order. Pure, for testing.
 */
export function diffCopy(copy: string[], now: string[]) {
  const left = new Map<string, number>();
  for (const k of now) left.set(k, (left.get(k) ?? 0) + 1);
  const back: number[] = [];
  copy.forEach((k, i) => {
    const n = left.get(k) ?? 0;
    if (n > 0) left.set(k, n - 1);
    else back.push(i);
  });
  const inCopy = new Map<string, number>();
  for (const k of copy) inCopy.set(k, (inCopy.get(k) ?? 0) + 1);
  const extra: number[] = [];
  now.forEach((k, i) => {
    const n = inCopy.get(k) ?? 0;
    if (n > 0) inCopy.set(k, n - 1);
    else extra.push(i);
  });
  const same = !back.length && !extra.length;
  const reordered = same && copy.some((k, i) => k !== now[i]);
  return { back, extra, reordered, same: same && !reordered };
}

/** "+2 −5", "order", or "same" for a list badge. */
export function diffLabel(d: ReturnType<typeof diffCopy>) {
  if (d.same) return 'same as now';
  if (d.reordered) return 'different order';
  return [d.back.length ? `${d.back.length} gone since` : '', d.extra.length ? `${d.extra.length} added since` : ''].filter(Boolean).join(' · ');
}
