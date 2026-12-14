import type { CSSProperties } from 'react';
import type { RemoteSelection } from '../tasks/TaskContext';
import { getUserColor } from './colorHash';

export function getRemoteSelectionStyle(selectors: RemoteSelection[]): CSSProperties | undefined {
  if (!selectors.length) return undefined;
  const primary = getUserColor(selectors[0].userId);
  return { '--remote-select-color': primary.hex } as CSSProperties;
}

export function RemoteSelectionTag({
  selectors,
  variant = 'floating',
}: {
  selectors: RemoteSelection[];
  variant?: 'floating' | 'inline';
}) {
  if (!selectors.length) return null;
  const primary = selectors[0];
  const primaryColor = getUserColor(primary.userId);
  const extraCount = selectors.length - 1;
  const allNames = selectors.map((item) => item.displayName).join(', ');

  return (
    <span
      className={variant === 'floating' ? 'remote-selection-tab' : 'remote-selection-inline-pill'}
      style={{ backgroundColor: primaryColor.hex }}
      title={allNames}
      data-remote-selection-badge="true"
    >
      <span className="truncate max-w-[140px]">{primary.displayName}</span>
      {extraCount > 0 && (
        <span className="inline-flex items-center gap-0.5 pl-0.5 opacity-95">
          {selectors.slice(1, 3).map((extra) => (
            <span
              key={extra.userId}
              className="w-1.5 h-1.5 rounded-full border border-white/80 shrink-0"
              style={{ backgroundColor: getUserColor(extra.userId).hex }}
            />
          ))}
          <span className="text-[9.5px] font-extrabold">+{extraCount}</span>
        </span>
      )}
    </span>
  );
}
