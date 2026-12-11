import type { ReactNode } from 'react';
import type { Item } from '../types';
import { MultiPlaylistChecks } from './MultiPlaylistChecks';

/**
 * Right-hand panel of a page with tickable titles: with two or more ticked, their shared
 * playlist checkboxes; otherwise (or when switched) the clicked title's own panel.
 */
export function SidePanel({ picked, showTicked, onShowTicked, onClear, onDone, focusTitle, children, empty }: {
  picked: Map<string, Item>;
  showTicked: boolean;
  onShowTicked: (on: boolean) => void;
  onClear: () => void;
  onDone?: (acctId: string) => void;
  /** Name of the clicked title, if any. */
  focusTitle?: string;
  /** The clicked title's panel. */
  children: ReactNode;
  empty: ReactNode;
}) {
  const many = picked.size >= 2;
  const ticked = many && (showTicked || !focusTitle);
  return (
    <>
      {many && focusTitle && (
        <div className="seg tabs pad-x side-switch">
          <button className={ticked ? 'on' : ''} onClick={() => onShowTicked(true)}>{picked.size} ticked</button>
          <button className={!ticked ? 'on' : ''} onClick={() => onShowTicked(false)} title={focusTitle}>
            <span className="ellipsis">{focusTitle}</span>
          </button>
        </div>
      )}
      {ticked ? <MultiPlaylistChecks items={[...picked.values()]} onClear={onClear} onDone={onDone} /> : focusTitle ? children : empty}
    </>
  );
}
