import {
  AlertTriangle,
  CheckCircle2,
  CheckSquare,
  Link2,
  RotateCcw,
  Search,
  SlidersHorizontal,
  StickyNote,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePreferences } from '../../app/Preferences';
import type { WorkspaceMember } from '../tasks/api';
import { changeNoteTrash, changeTaskTrash, listTrash, restoreTrashBatch } from './api';
import type { BatchRestoreItem, TrashFilters, TrashItem, TrashPage } from './api';

type Props = {
  workspaceId: string;
  canEdit: boolean;
  members?: WorkspaceMember[];
  currentUserId?: string;
  onRestored: () => Promise<void>;
};

const NOTE_SWATCH: Record<'yellow' | 'green' | 'pink', string> = {
  yellow: '#eab308',
  green: '#10b981',
  pink: '#ec4899',
};

function itemKey(item: Pick<TrashItem, 'type' | 'id'>): string {
  return `${item.type}:${item.id}`;
}

function formatDeletedRelative(dateString: string, locale: string): string {
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const minutes = Math.max(0, Math.floor(diffMs / 60_000));
  const rtf = new Intl.RelativeTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', { numeric: 'auto' });
  if (minutes < 1) return locale === 'vi' ? 'Vừa xong' : 'Just now';
  if (minutes < 60) return rtf.format(-minutes, 'minute');
  if (minutes < 1_440) return rtf.format(-Math.floor(minutes / 60), 'hour');
  if (minutes < 43_200) return rtf.format(-Math.floor(minutes / 1_440), 'day');
  return new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', { dateStyle: 'medium' }).format(date);
}

export default function TrashView({
  workspaceId,
  canEdit,
  members = [],
  currentUserId,
  onRestored,
}: Props) {
  const { t, locale } = usePreferences();

  const [type, setType] = useState<'all' | 'tasks' | 'notes'>('all');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [deletedRange, setDeletedRange] = useState<'all' | 'today' | '7d' | '30d' | 'older'>('all');
  const [deletedBy, setDeletedBy] = useState('');
  const [sort, setSort] = useState<'deleted_desc' | 'deleted_asc' | 'name_asc'>('deleted_desc');
  const [status, setStatus] = useState<'' | 'todo' | 'in_progress' | 'done'>('');
  const [priority, setPriority] = useState<'' | 'high' | 'normal' | 'low'>('');
  const [noteColor, setNoteColor] = useState<'' | 'yellow' | 'green' | 'pink'>('');
  const [noteLink, setNoteLink] = useState<'all' | 'standalone' | 'attached' | 'blocked'>('all');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [page, setPage] = useState(1);

  const [result, setResult] = useState<TrashPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [feedback, setFeedback] = useState<{ type: 'success' | 'warn'; text: string } | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const filters: TrashFilters = useMemo(
    () => ({
      type,
      page,
      query: debouncedQuery || undefined,
      deletedRange,
      deletedBy: deletedBy || undefined,
      sort,
      status: type === 'notes' ? '' : status,
      priority: type === 'notes' ? '' : priority,
      noteColor: type === 'tasks' ? '' : noteColor,
      noteLink: type === 'tasks' ? 'all' : noteLink,
    }),
    [type, page, debouncedQuery, deletedRange, deletedBy, sort, status, priority, noteColor, noteLink],
  );

  const reload = useCallback(async () => {
    setError(false);
    setLoading(true);
    try {
      const data = await listTrash(workspaceId, filters);
      setResult(data);
      setSelectedKeys(new Set());
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [workspaceId, filters]);

  useEffect(() => {
    queueMicrotask(() => {
      void reload();
    });
  }, [reload]);

  const advancedCount =
    (type !== 'notes' ? (status ? 1 : 0) + (priority ? 1 : 0) : 0) +
    (type !== 'tasks' ? (noteColor ? 1 : 0) + (noteLink !== 'all' ? 1 : 0) : 0);

  const hasActiveFilters =
    type !== 'all' ||
    Boolean(debouncedQuery) ||
    deletedRange !== 'all' ||
    Boolean(deletedBy) ||
    sort !== 'deleted_desc' ||
    advancedCount > 0;

  const resetAllFilters = () => {
    setType('all');
    setSearchInput('');
    setDebouncedQuery('');
    setDeletedRange('all');
    setDeletedBy('');
    setSort('deleted_desc');
    setStatus('');
    setPriority('');
    setNoteColor('');
    setNoteLink('all');
    setPage(1);
  };

  const handleTypeChange = (nextType: 'all' | 'tasks' | 'notes') => {
    setType(nextType);
    if (nextType === 'tasks') {
      setNoteColor('');
      setNoteLink('all');
    } else if (nextType === 'notes') {
      setStatus('');
      setPriority('');
    }
    setPage(1);
    setResult(null);
  };

  const restoreSingle = async (item: TrashItem) => {
    if (!result || busyKey) return;
    const key = itemKey(item);
    setBusyKey(key);
    setError(false);
    setFeedback(null);
    try {
      if (item.type === 'task') {
        await changeTaskTrash(workspaceId, item.id, item.version, false);
      } else {
        await changeNoteTrash(workspaceId, item.id, result.canvasVersion, false);
      }
      await onRestored();
      await reload();
    } catch {
      await reload();
      setError(true);
    } finally {
      setBusyKey(null);
    }
  };

  const restoreWithParentTask = async (noteItem: Extract<TrashItem, { type: 'note' }>) => {
    if (!result || busyKey) return;
    setBusyKey(itemKey(noteItem));
    setError(false);
    setFeedback(null);
    try {
      const response = await restoreTrashBatch(workspaceId, {
        items: [{ type: 'note', id: noteItem.id, includeParentTask: true }],
        canvasVersion: result.canvasVersion,
      });
      if (response.skipped.length > 0 && response.restoredNoteIds.length === 0) {
        setFeedback({ type: 'warn', text: t('trashBatchPartial') });
      }
      await onRestored();
      await reload();
    } catch {
      await reload();
      setError(true);
    } finally {
      setBusyKey(null);
    }
  };

  const handleBatchRestore = async () => {
    if (!result || busyKey || selectedKeys.size === 0) return;
    const selectedItems = result.items.filter((item) => selectedKeys.has(itemKey(item)));
    if (selectedItems.length === 0) return;

    const batchItems: BatchRestoreItem[] = selectedItems.map((item) =>
      item.type === 'task'
        ? { type: 'task', id: item.id, version: item.version }
        : { type: 'note', id: item.id, includeParentTask: item.parentTaskDeleted },
    );

    setBusyKey('batch');
    setError(false);
    setFeedback(null);
    try {
      const response = await restoreTrashBatch(workspaceId, {
        items: batchItems,
        canvasVersion: result.canvasVersion,
      });
      setSelectedKeys(new Set());
      if (response.skipped.length > 0) {
        setFeedback({ type: 'warn', text: t('trashBatchPartial') });
      } else {
        setFeedback({ type: 'success', text: t('trashBatchRestored') });
      }
      await onRestored();
      await reload();
    } catch {
      await reload();
      setError(true);
    } finally {
      setBusyKey(null);
    }
  };

  const visibleItems = result?.items ?? [];
  const allVisibleSelected =
    visibleItems.length > 0 && visibleItems.every((item) => selectedKeys.has(itemKey(item)));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedKeys(new Set());
      return;
    }
    setSelectedKeys(new Set(visibleItems.map(itemKey)));
  };

  const toggleSelectItem = (item: TrashItem) => {
    const key = itemKey(item);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const memberNameById = useMemo(
    () => new Map(members.map((m) => [m.id, m.displayName])),
    [members],
  );

  const statusLabel = (s?: 'todo' | 'in_progress' | 'done') =>
    s === 'todo' ? t('TODO') : s === 'done' ? t('DONE') : t('IN_PROGRESS');

  const priorityLabel = (p?: 'low' | 'normal' | 'high') =>
    p === 'high' ? t('highPriority') : p === 'low' ? t('lowPriority') : t('normalPriority');

  const counts = result?.counts;

  const activeChips: Array<{ key: string; label: string; onClear: () => void }> = [];
  if (type !== 'all') {
    activeChips.push({
      key: 'type',
      label: `${t('trashItemType')}: ${t(type === 'tasks' ? 'trashTasks' : 'trashNotes')}`,
      onClear: () => handleTypeChange('all'),
    });
  }
  if (debouncedQuery) {
    activeChips.push({
      key: 'query',
      label: `"${debouncedQuery}"`,
      onClear: () => {
        setSearchInput('');
        setDebouncedQuery('');
        setPage(1);
      },
    });
  }
  if (deletedRange !== 'all') {
    const rangeKey =
      deletedRange === 'today'
        ? 'trashRangeToday'
        : deletedRange === '7d'
          ? 'trashRange7d'
          : deletedRange === '30d'
            ? 'trashRange30d'
            : 'trashRangeOlder';
    activeChips.push({
      key: 'range',
      label: `${t('trashDeletedRange')}: ${t(rangeKey)}`,
      onClear: () => {
        setDeletedRange('all');
        setPage(1);
      },
    });
  }
  if (deletedBy) {
    const actorName =
      deletedBy === currentUserId
        ? t('trashDeletedByMe')
        : (memberNameById.get(deletedBy) ?? deletedBy.slice(0, 8));
    activeChips.push({
      key: 'deletedBy',
      label: `${t('trashDeletedBy')}: ${actorName}`,
      onClear: () => {
        setDeletedBy('');
        setPage(1);
      },
    });
  }
  if (status && type !== 'notes') {
    activeChips.push({
      key: 'status',
      label: `${t('status')}: ${statusLabel(status)}`,
      onClear: () => {
        setStatus('');
        setPage(1);
      },
    });
  }
  if (priority && type !== 'notes') {
    activeChips.push({
      key: 'priority',
      label: priorityLabel(priority),
      onClear: () => {
        setPriority('');
        setPage(1);
      },
    });
  }
  if (noteColor && type !== 'tasks') {
    activeChips.push({
      key: 'noteColor',
      label: `${t('noteColor')}: ${t(noteColor)}`,
      onClear: () => {
        setNoteColor('');
        setPage(1);
      },
    });
  }
  if (noteLink !== 'all' && type !== 'tasks') {
    const linkKey =
      noteLink === 'standalone'
        ? 'trashNoteStandalone'
        : noteLink === 'attached'
          ? 'trashNoteAttached'
          : 'trashNoteBlocked';
    activeChips.push({
      key: 'noteLink',
      label: `${t('trashNoteLink')}: ${t(linkKey)}`,
      onClear: () => {
        setNoteLink('all');
        setPage(1);
      },
    });
  }

  return (
    <section className="trash-pane" aria-label={t('trash')}>
      <header className="trash-header">
        <span className="pane-heading-icon">
          <Trash2 size={21} />
        </span>
        <div className="min-w-0 flex-1">
          <h1>{t('trash')}</h1>
          <p>{t('trashInfo')}</p>
        </div>
        {counts && (
          <div className="trash-header-summary" aria-label={t('trash')}>
            <span>{counts.all} {t('trashAll')}</span>
            <span aria-hidden="true">·</span>
            <span>{counts.tasks} {t('trashTasks')}</span>
            <span aria-hidden="true">·</span>
            <span>{counts.notes} {t('trashNotes')}</span>
          </div>
        )}
      </header>

      {/* 2-Tier Detailed Filter Bar */}
      <div className="trash-filter-panel">
        <div className="trash-filter-row">
          <div className="trash-search-box">
            <Search size={15} className="text-on-surface-variant shrink-0" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={t('trashSearchPlaceholder')}
              aria-label={t('trashSearchPlaceholder')}
            />
            {searchInput && (
              <button
                type="button"
                className="trash-clear-icon"
                onClick={() => {
                  setSearchInput('');
                  setDebouncedQuery('');
                  setPage(1);
                }}
                aria-label={t('trashClearFilters')}
              >
                <X size={14} />
              </button>
            )}
          </div>

          <label className="trash-select-wrap">
            <span className="sr-only">{t('trashItemType')}</span>
            <select
              aria-label={t('trashItemType')}
              value={type}
              onChange={(e) => handleTypeChange(e.target.value as 'all' | 'tasks' | 'notes')}
            >
              <option value="all">
                {t('trashItemType')}: {t('trashAll')}{typeof counts?.all === 'number' ? ` (${counts.all})` : ''}
              </option>
              <option value="tasks">
                {t('trashTasks')}{typeof counts?.tasks === 'number' ? ` (${counts.tasks})` : ''}
              </option>
              <option value="notes">
                {t('trashNotes')}{typeof counts?.notes === 'number' ? ` (${counts.notes})` : ''}
              </option>
            </select>
          </label>

          <label className="trash-select-wrap">
            <span className="sr-only">{t('trashDeletedRange')}</span>
            <select
              aria-label={t('trashDeletedRange')}
              value={deletedRange}
              onChange={(e) => {
                setDeletedRange(e.target.value as typeof deletedRange);
                setPage(1);
              }}
            >
              <option value="all">{t('trashDeletedRange')}: {t('trashRangeAll')}</option>
              <option value="today">{t('trashRangeToday')}</option>
              <option value="7d">{t('trashRange7d')}</option>
              <option value="30d">{t('trashRange30d')}</option>
              <option value="older">{t('trashRangeOlder')}</option>
            </select>
          </label>

          <label className="trash-select-wrap">
            <span className="sr-only">{t('trashDeletedBy')}</span>
            <select
              aria-label={t('trashDeletedBy')}
              value={deletedBy}
              onChange={(e) => {
                setDeletedBy(e.target.value);
                setPage(1);
              }}
            >
              <option value="">{t('trashDeletedBy')}: {t('trashAllMembers')}</option>
              {currentUserId && (
                <option value={currentUserId}>{t('trashDeletedByMe')}</option>
              )}
              {members
                .filter((m) => m.id !== currentUserId)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName}
                  </option>
                ))}
            </select>
          </label>

          <label className="trash-select-wrap">
            <span className="sr-only">{t('trashSort')}</span>
            <select
              aria-label={t('trashSort')}
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as typeof sort);
                setPage(1);
              }}
            >
              <option value="deleted_desc">{t('trashSortNewest')}</option>
              <option value="deleted_asc">{t('trashSortOldest')}</option>
              <option value="name_asc">{t('trashSortName')}</option>
            </select>
          </label>

          <button
            type="button"
            className={`trash-advanced-toggle ${showAdvanced || advancedCount > 0 ? 'is-active' : ''}`}
            aria-expanded={showAdvanced}
            onClick={() => setShowAdvanced((prev) => !prev)}
          >
            <SlidersHorizontal size={14} />
            <span>{t('trashAdvancedFilters')}</span>
            {advancedCount > 0 && <span className="trash-filter-badge">{advancedCount}</span>}
          </button>

          {hasActiveFilters && (
            <button type="button" className="trash-reset-btn" onClick={resetAllFilters}>
              {t('trashResetFilters')}
            </button>
          )}
        </div>

        {/* Tier 2: Contextual Task & Note Attribute Filters */}
        {showAdvanced && (
          <div className="trash-advanced-panel">
            {type !== 'notes' && (
              <div className="trash-advanced-group">
                <span className="trash-advanced-label">{t('trashTaskFilters')}</span>
                <div className="trash-chip-row">
                  <button
                    type="button"
                    className={`trash-chip-btn ${status === '' ? 'is-selected' : ''}`}
                    onClick={() => { setStatus(''); setPage(1); }}
                  >
                    {t('trashAnyOption')}
                  </button>
                  {(['todo', 'in_progress', 'done'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      className={`trash-chip-btn ${status === s ? 'is-selected' : ''}`}
                      onClick={() => { setStatus(status === s ? '' : s); setPage(1); }}
                    >
                      {statusLabel(s)}
                    </button>
                  ))}
                  <span className="trash-chip-divider" aria-hidden="true" />
                  {(['high', 'normal', 'low'] as const).map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`trash-chip-btn ${priority === p ? 'is-selected' : ''}`}
                      onClick={() => { setPriority(priority === p ? '' : p); setPage(1); }}
                    >
                      {priorityLabel(p)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {type !== 'tasks' && (
              <div className="trash-advanced-group">
                <span className="trash-advanced-label">{t('trashNoteFilters')}</span>
                <div className="trash-chip-row">
                  {(['yellow', 'green', 'pink'] as const).map((color) => (
                    <button
                      key={color}
                      type="button"
                      className={`trash-chip-btn ${noteColor === color ? 'is-selected' : ''}`}
                      onClick={() => { setNoteColor(noteColor === color ? '' : color); setPage(1); }}
                    >
                      <span
                        className="trash-color-dot"
                        style={{ backgroundColor: NOTE_SWATCH[color] }}
                        aria-hidden="true"
                      />
                      <span>{t(color)}</span>
                    </button>
                  ))}
                  <span className="trash-chip-divider" aria-hidden="true" />
                  {(
                    [
                      { id: 'all', key: 'trashAnyOption' },
                      { id: 'standalone', key: 'trashNoteStandalone' },
                      { id: 'attached', key: 'trashNoteAttached' },
                      { id: 'blocked', key: 'trashNoteBlocked' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`trash-chip-btn ${noteLink === opt.id ? 'is-selected' : ''}`}
                      onClick={() => { setNoteLink(opt.id); setPage(1); }}
                    >
                      {t(opt.key)}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Active Filter Chips */}
        {activeChips.length > 0 && (
          <div className="trash-filter-chips">
            {activeChips.map((chip) => (
              <button
                key={chip.key}
                type="button"
                className="trash-active-chip"
                onClick={chip.onClear}
              >
                <span>{chip.label}</span>
                <X size={12} />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Feedback & Errors */}
      {feedback && (
        <p
          role={feedback.type === 'warn' ? 'alert' : 'status'}
          className={`trash-feedback ${feedback.type === 'warn' ? 'cc-alert-warn' : 'cc-alert-success'}`}
        >
          {feedback.type === 'success' ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
          <span>{feedback.text}</span>
        </p>
      )}

      {error && (
        <p className="task-message" role="alert">
          {t('trashFailed')}{' '}
          <button type="button" onClick={() => void reload()}>
            {t('retry')}
          </button>
        </p>
      )}

      {/* Bulk Restore Bar */}
      {canEdit && visibleItems.length > 0 && (
        <div className="trash-bulk-bar">
          <label className="trash-select-all">
            <input
              type="checkbox"
              checked={allVisibleSelected}
              disabled={busyKey !== null}
              onChange={toggleSelectAll}
            />
            <span>{t('trashSelectAll')}</span>
          </label>

          {selectedKeys.size > 0 && (
            <div className="trash-bulk-actions">
              <span className="text-xs font-semibold text-on-surface-variant">
                {t('trashSelectedCount')}: <strong className="text-on-surface">{selectedKeys.size}</strong>
              </span>
              <button
                type="button"
                className="trash-bulk-restore-btn"
                disabled={busyKey !== null}
                onClick={() => void handleBatchRestore()}
              >
                <RotateCcw size={14} />
                <span>
                  {t('restoreSelected')} ({selectedKeys.size})
                </span>
              </button>
              <button
                type="button"
                className="trash-bulk-clear-btn"
                disabled={busyKey !== null}
                onClick={() => setSelectedKeys(new Set())}
              >
                {t('trashClearSelection')}
              </button>
            </div>
          )}
        </div>
      )}

      {loading && !result && !error && (
        <p className="task-message" role="status">
          {t('loading')}
        </p>
      )}

      {!loading && result && visibleItems.length === 0 && (
        hasActiveFilters && counts?.all !== 0 ? (
          <div className="trash-empty-filtered">
            <p>{t('trashFilteredEmpty')}</p>
            <button type="button" className="secondary-action" onClick={resetAllFilters}>
              {t('trashClearFilters')}
            </button>
          </div>
        ) : (
          <p className="trash-empty">{t('trashEmpty')}</p>
        )
      )}

      {/* Unified Trash Items List */}
      <ul className="trash-list">
        {visibleItems.map((item) => {
          const key = itemKey(item);
          const isChecked = selectedKeys.has(key);
          const isBusy = busyKey === key || busyKey === 'batch';
          const exactDeletedTime = new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', {
            dateStyle: 'medium',
            timeStyle: 'short',
          }).format(new Date(item.deletedAt));
          const relativeDeleted = formatDeletedRelative(item.deletedAt, locale);

          return (
            <li key={key} className={`trash-list-row ${isChecked ? 'is-selected' : ''}`}>
              {canEdit && (
                <input
                  type="checkbox"
                  className="trash-row-checkbox"
                  checked={isChecked}
                  disabled={busyKey !== null}
                  aria-label={item.type === 'task' ? item.title : item.text?.trim() || t('note')}
                  onChange={() => toggleSelectItem(item)}
                />
              )}

              <span
                className={`trash-item-icon ${item.type === 'note' ? 'is-note' : 'is-task'}`}
                style={
                  item.type === 'note' && item.color
                    ? { borderColor: NOTE_SWATCH[item.color] }
                    : undefined
                }
              >
                {item.type === 'task' ? <CheckSquare size={16} /> : <StickyNote size={16} />}
              </span>

              <div className="trash-item-copy">
                <div className="trash-item-title-row">
                  <span className={`trash-type-pill ${item.type === 'task' ? 'cc-badge-teal' : 'cc-badge-warn'}`}>
                    {item.type === 'note' && item.color && (
                      <span
                        className="trash-color-dot"
                        style={{ backgroundColor: NOTE_SWATCH[item.color] }}
                        aria-hidden="true"
                      />
                    )}
                    <span>{item.type === 'task' ? t('task') : t('note')}</span>
                  </span>

                  <strong className="trash-item-title">
                    {item.type === 'task' ? item.title : item.text?.trim() || t('note')}
                  </strong>
                </div>

                {item.type === 'task' && item.descriptionPreview && (
                  <p className="trash-item-preview">{item.descriptionPreview}</p>
                )}

                <div className="trash-item-meta">
                  {item.type === 'task' && (
                    <>
                      {item.status && (
                        <span className="trash-meta-badge">{statusLabel(item.status)}</span>
                      )}
                      {item.priority && (
                        <span className="trash-meta-badge">{priorityLabel(item.priority)}</span>
                      )}
                    </>
                  )}

                  {item.type === 'note' && item.parentTaskTitle && (
                    <button
                      type="button"
                      className={`trash-meta-badge trash-parent-link ${item.parentTaskDeleted ? 'is-blocked' : ''}`}
                      title={item.parentTaskDeleted ? t('restoreParentFirst') : `${t('trashAttachedTo')}: ${item.parentTaskTitle}`}
                      onClick={() => {
                        setType('all');
                        setSearchInput(item.parentTaskTitle ?? '');
                        setDebouncedQuery(item.parentTaskTitle ?? '');
                        setPage(1);
                      }}
                    >
                      <Link2 size={11} />
                      <span>
                        {t('trashAttachedTo')}: {item.parentTaskTitle}
                      </span>
                    </button>
                  )}

                  {item.deletedBy && (
                    <span className="trash-meta-inline">
                      <UserIcon size={11} />
                      <span>{item.deletedBy.displayName}</span>
                    </span>
                  )}

                  <time dateTime={item.deletedAt} title={exactDeletedTime}>
                    {relativeDeleted}
                  </time>
                </div>

                {item.type === 'note' && item.parentTaskDeleted && (
                  <small className="trash-blocked-hint">
                    <AlertTriangle size={12} />
                    <span>{t('restoreParentFirst')}</span>
                  </small>
                )}
              </div>

              {canEdit && (
                <div className="trash-row-actions">
                  {item.type === 'note' && item.parentTaskDeleted ? (
                    <button
                      className="secondary-action trash-restore-parent-btn"
                      type="button"
                      title={t('restoreWithParent')}
                      disabled={busyKey !== null}
                      onClick={() => void restoreWithParentTask(item)}
                    >
                      <RotateCcw size={15} />
                      <span>{isBusy ? t('loading') : t('restoreWithParent')}</span>
                    </button>
                  ) : (
                    <button
                      className="secondary-action"
                      type="button"
                      title={t('restore')}
                      disabled={busyKey !== null}
                      onClick={() => void restoreSingle(item)}
                    >
                      <RotateCcw size={15} />
                      <span>{isBusy ? t('loading') : t('restore')}</span>
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {result && (page > 1 || result.nextPage !== null) && (
        <div className="trash-pagination">
          <button
            type="button"
            disabled={page === 1}
            onClick={() => {
              setPage(page - 1);
              setResult(null);
            }}
          >
            ←
          </button>
          <span>{page}</span>
          <button
            type="button"
            disabled={result.nextPage === null}
            onClick={() => {
              setPage(page + 1);
              setResult(null);
            }}
          >
            →
          </button>
        </div>
      )}
    </section>
  );
}
