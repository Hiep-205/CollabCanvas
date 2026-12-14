import { Fragment, useState, useEffect, useRef } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUpDown,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Flag,
  Inbox,
  ListChecks,
  Lock,
  MoreHorizontal,
  Network,
  Play,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import { usePreferences } from '../../app/Preferences';
import { getRemoteSelectionStyle, RemoteSelectionTag } from '../realtime/SelectionPresenceBadge';
import { getUserColor } from '../realtime/colorHash';
import type { RemoteSelection } from '../tasks/TaskContext';
import { LABEL_COLOR_PALETTE, type Task, type TaskStatus, type WorkspaceLabel } from '../tasks/model';
import type { WorkspaceMember } from '../tasks/api';
import { isBottleneckTask } from '../canvas/relationships';
import { TaskCalendar } from './TaskCalendar';

const STATUSES: TaskStatus[] = ['TODO', 'IN_PROGRESS', 'DONE'];

type Props = {
  tasks: Task[];
  members: WorkspaceMember[];
  labels?: WorkspaceLabel[];
  blockedBy: Map<string, Task[]>;
  selectedTaskId: string | null;
  remoteSelections?: RemoteSelection[];
  canEdit: boolean;
  now: number;
  viewMode?: 'kanban' | 'list' | 'calendar';
  canvasTaskIds?: ReadonlySet<string>;
  onOpenOnCanvas?: (taskId: string) => void;
  onCreateTask: (status: TaskStatus, title: string) => Promise<boolean>;
  onQuickCreateAtDate?: (title: string, dueAt: string) => Promise<boolean>;
  onRescheduleTask?: (taskId: string, dueAt: string | null) => Promise<boolean>;
  onSelectTask: (id: string) => void;
  onMoveTask: (id: string, status: TaskStatus, orderedColumnIds?: string[]) => void;
};

export default function KanbanBoard({
  tasks,
  members,
  labels = [],
  blockedBy,
  selectedTaskId,
  remoteSelections = [],
  canEdit,
  now,
  viewMode = 'kanban',
  canvasTaskIds,
  onOpenOnCanvas,
  onCreateTask,
  onQuickCreateAtDate,
  onRescheduleTask,
  onSelectTask,
  onMoveTask,
}: Props) {
  const { locale, t } = usePreferences();
  const [dropTarget, setDropTarget] = useState<TaskStatus | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [draggingTaskId, setDraggingTaskId] = useState<string | null>(null);
  const [recentlyMovedTaskId, setRecentlyMovedTaskId] = useState<string | null>(null);
  const movedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (movedTimerRef.current) window.clearTimeout(movedTimerRef.current);
    };
  }, []);

  const [composerStatus, setComposerStatus] = useState<TaskStatus | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [composerError, setComposerError] = useState<'required' | 'save' | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [activeBlockerPopoverId, setActiveBlockerPopoverId] = useState<string | null>(null);
  const [columnMenuStatus, setColumnMenuStatus] = useState<TaskStatus | null>(null);
  const [columnSort, setColumnSort] = useState<Record<TaskStatus, 'default' | 'due' | 'priority'>>({
    TODO: 'default',
    IN_PROGRESS: 'default',
    DONE: 'default',
  });

  const closeComposer = () => {
    setComposerStatus(null);
    setDraftTitle('');
    setComposerError(null);
  };

  const openComposer = (status: TaskStatus) => {
    setComposerStatus(status);
    setComposerError(null);
  };

  const sortTasks = (columnTasks: Task[], sortMode: 'default' | 'due' | 'priority') => {
    if (sortMode === 'due') {
      return [...columnTasks].sort((a, b) => {
        if (!a.dueAt) return 1;
        if (!b.dueAt) return -1;
        return new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
      });
    }
    if (sortMode === 'priority') {
      const pWeight = { high: 3, normal: 2, low: 1 };
      return [...columnTasks].sort((a, b) => (pWeight[b.priority || 'normal'] || 2) - (pWeight[a.priority || 'normal'] || 2));
    }
    return columnTasks;
  };

  const getPriorityInfo = (task: Task) => {
    if (task.status === 'DONE') {
      return {
        label: locale === 'vi' ? 'Đã hoàn thành' : 'Completed',
        badgeClass: 'cc-badge-done',
        dotClass: 'bg-emerald-500',
        isDone: true,
      };
    }
    if (task.priority === 'high') {
      return {
        label: locale === 'vi' ? 'Ưu tiên: Cao' : 'Priority: High',
        badgeClass: 'cc-badge-high',
        dotClass: 'bg-rose-500',
        isDone: false,
      };
    }
    if (task.priority === 'low') {
      return {
        label: locale === 'vi' ? 'Ưu tiên: Thấp' : 'Priority: Low',
        badgeClass: 'cc-badge-low',
        dotClass: 'bg-teal-500',
        isDone: false,
      };
    }
    return {
      label: locale === 'vi' ? 'Ưu tiên: Trung bình' : 'Priority: Medium',
      badgeClass: 'cc-badge-medium',
      dotClass: 'bg-amber-500',
      isDone: false,
    };
  };

  const renderCanvasBridgeButton = (task: Task, variant: 'card' | 'list') => {
    if (!onOpenOnCanvas) return null;
    const isOnCanvas = Boolean(canvasTaskIds?.has(task.id));
    if (!isOnCanvas && !canEdit) return null;

    const actionTitle = isOnCanvas ? t('locateOnCanvas') : t('placeOnCanvas');
    const label = isOnCanvas
      ? variant === 'card'
        ? t('onCanvasBadge')
        : t('locateOnCanvas')
      : t('placeOnCanvas');

    return (
      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onOpenOnCanvas(task.id);
        }}
        title={actionTitle}
        aria-label={`${actionTitle}: ${task.title}`}
        className={`inline-flex items-center gap-1 rounded-md border text-[11px] whitespace-nowrap transition-all cursor-pointer ${
          variant === 'list' ? 'px-2 py-1' : 'px-2 py-0.5'
        } ${
          isOnCanvas
            ? 'bg-primary/10 text-primary border-primary/30 hover:bg-primary/15 font-semibold'
            : `border-outline-variant/50 text-on-surface-variant hover:text-primary hover:border-primary/40 hover:bg-surface-container-high font-medium ${
                variant === 'card' ? 'opacity-80 group-hover:opacity-100' : ''
              }`
        }`}
      >
        <Network size={12} className="shrink-0" />
        <span>{label}</span>
      </button>
    );
  };

  // ================= LIST VIEW MODE =================
  if (viewMode === 'list') {
    return (
      <div className="bg-surface-container-low border border-outline-variant/50 rounded-2xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-outline-variant/40 bg-surface-container text-on-surface-variant font-semibold">
                <th className="py-3 px-4">Mã thẻ</th>
                <th className="py-3 px-4 min-w-[260px]">Tên công việc</th>
                <th className="py-3 px-4">Trạng thái</th>
                <th className="py-3 px-4">Mức ưu tiên</th>
                <th className="py-3 px-4">Hạn chót</th>
                <th className="py-3 px-4">Vướng mắc</th>
                <th className="py-3 px-4">Người phụ trách</th>
                {onOpenOnCanvas && <th className="py-3 px-4">Canvas</th>}
                <th className="py-3 px-4 text-right">Tiến độ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-outline-variant/25">
              {tasks.length === 0 ? (
                <tr>
                  <td colSpan={onOpenOnCanvas ? 9 : 8} className="py-12 text-center text-on-surface-variant">
                    Chưa có công việc nào
                  </td>
                </tr>
              ) : (
                tasks.map((task, idx) => {
                  const blockers = blockedBy.get(task.id) || [];
                  const priority = getPriorityInfo(task);
                  const isBottleneck = isBottleneckTask(task, now);
                  const isOverdue = Boolean(task.dueAt && new Date(task.dueAt).getTime() < now && task.status !== 'DONE');
                  const taskCode = `#TK-${task.id.slice(-4).toUpperCase() || (idx + 1)}`;
                  const checklistTotal = task.checklist?.length || 0;
                  const checklistDone = task.checklist?.filter((i) => i.isDone).length || 0;
                  const checklistPercent = checklistTotal ? Math.round((checklistDone / checklistTotal) * 100) : task.status === 'DONE' ? 100 : 0;
                  const rowSelectors = remoteSelections.filter((item) => item.taskId === task.id);
                  const rowRemoteColor = rowSelectors.length ? getUserColor(rowSelectors[0].userId).hex : null;
                  const tableBottleneckTooltip = task.blockedReason && isOverdue
                    ? `Điểm nghẽn: Vừa quá hạn vừa có vướng mắc: ${task.blockedReason}`
                    : isOverdue
                    ? `Điểm nghẽn: Công việc đã quá hạn chót (${new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', { day: '2-digit', month: '2-digit' }).format(new Date(task.dueAt!))}) mà chưa hoàn thành`
                    : task.blockedReason
                    ? `Điểm nghẽn: Vướng mắc - ${task.blockedReason}`
                    : 'Công việc này đang là điểm nghẽn của luồng tiến độ';

                  return (
                    <tr
                      key={task.id}
                      style={rowRemoteColor ? { boxShadow: `inset 3px 0 0 ${rowRemoteColor}` } : undefined}
                      data-remote-selectors={rowSelectors.length ? rowSelectors.map((item) => item.displayName).join(', ') : undefined}
                      className={`hover:bg-surface-container-high/70 transition-colors cursor-pointer ${
                        selectedTaskId === task.id ? 'bg-primary/5 ring-1 ring-inset ring-primary/40' : ''
                      }`}
                      onClick={() => onSelectTask(task.id)}
                    >
                      <td className="py-3 px-4 font-mono text-on-surface-variant text-[11px]">{taskCode}</td>
                      <td className="py-3 px-4">
                        <div className="flex flex-col">
                          <span className="font-semibold text-on-surface hover:text-primary transition-colors flex flex-wrap items-center gap-1.5">
                            <span>{task.title}</span>
                            <RemoteSelectionTag selectors={rowSelectors} variant="inline" />
                            {(task.labelIds ?? []).map((lid) => {
                              const lbl = labels.find((item) => item.id === lid);
                              if (!lbl) return null;
                              const palette = LABEL_COLOR_PALETTE[lbl.color] ?? LABEL_COLOR_PALETTE.teal;
                              return (
                                <span
                                  key={lbl.id}
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-bold ${palette.badge}`}
                                >
                                  <span className={`w-1.5 h-1.5 rounded-full ${palette.dot}`} />
                                  <span>{lbl.name}</span>
                                </span>
                              );
                            })}
                            {isBottleneck && (
                              <span
                                className="cc-badge-danger px-1.5 py-0.5 rounded text-[10px] font-bold border inline-flex items-center gap-1 cursor-help"
                                title={tableBottleneckTooltip}
                              >
                                <AlertTriangle size={11} />
                                <span>Nghẽn</span>
                              </span>
                            )}
                          </span>
                          {task.description && (
                            <span className="text-[11px] text-on-surface-variant line-clamp-1 mt-0.5">
                              {task.description}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                            task.status === 'DONE'
                              ? 'cc-badge-done'
                              : task.status === 'IN_PROGRESS'
                              ? 'cc-badge-teal'
                              : 'cc-badge-neutral'
                          }`}
                        >
                          {t(task.status)}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <span className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${priority.badgeClass} inline-flex items-center gap-1.5`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${priority.dotClass}`} />
                          {priority.label}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-on-surface-variant text-[11px]">
                        {task.dueAt ? (
                          <span
                            className={`inline-flex items-center gap-1 ${
                              isOverdue
                                ? 'cc-badge-danger font-semibold px-1.5 py-0.5 rounded border'
                                : 'text-on-surface'
                            }`}
                            title={isOverdue ? `Quá hạn: ${new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(task.dueAt))}` : 'Hạn chót'}
                          >
                            {isOverdue ? <Clock size={12} /> : <Calendar size={12} className="text-primary" />}
                            {new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', { day: '2-digit', month: '2-digit' }).format(new Date(task.dueAt))}
                            {isOverdue && <span className="text-[9px] uppercase font-bold">Trễ</span>}
                          </span>
                        ) : (
                          '--'
                        )}
                      </td>
                      <td className="py-3 px-4">
                        {blockers.length > 0 ? (
                          <span className="cc-badge-warn px-2 py-0.5 rounded text-[11px] border inline-flex items-center gap-1 font-medium">
                            <Lock size={11} />
                            Chờ {blockers.length} việc
                          </span>
                        ) : task.blockedReason ? (
                          <span className="cc-badge-danger px-2 py-0.5 rounded text-[11px] border inline-flex items-center gap-1 font-medium" title={task.blockedReason}>
                            <AlertTriangle size={11} />
                            Vướng mắc
                          </span>
                        ) : (
                          <span className="text-on-surface-variant/40">--</span>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex -space-x-1.5 items-center">
                          {task.assigneeIds && task.assigneeIds.length > 0 ? (
                            task.assigneeIds.slice(0, 2).map((id) => {
                              const member = members.find((m) => m.id === id);
                              return (
                                <div key={id} className="w-6 h-6 rounded-full bg-primary/15 text-primary border border-primary/30 flex items-center justify-center font-bold text-[10px]" title={member?.displayName ?? id}>
                                  {(member?.displayName ?? '?').slice(0, 2).toUpperCase()}
                                </div>
                              );
                            })
                          ) : (
                            <span className="text-on-surface-variant/40">--</span>
                          )}
                        </div>
                      </td>
                      {onOpenOnCanvas && (
                        <td className="py-3 px-4">
                          {renderCanvasBridgeButton(task, 'list') ?? (
                            <span className="text-on-surface-variant/40">--</span>
                          )}
                        </td>
                      )}
                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <div className="w-16 bg-surface-container-highest h-1.5 rounded-full overflow-hidden">
                            <div className="bg-primary h-full rounded-full" style={{ width: `${checklistPercent}%` }} />
                          </div>
                          <span className="font-mono text-[11px] text-on-surface font-medium tabular-nums">{checklistPercent}%</span>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (viewMode === 'calendar') {
    return (
      <TaskCalendar
        tasks={tasks}
        members={members}
        labels={labels}
        canEdit={canEdit}
        now={now}
        onSelectTask={onSelectTask}
        onQuickCreateTask={onQuickCreateAtDate}
        onRescheduleTask={onRescheduleTask}
      />
    );
  }

  // ================= KANBAN THREE-COLUMN GRID =================
  return (
    <div className="kanban-board grid grid-cols-1 md:grid-cols-3 gap-5 items-start" aria-label={t('kanban')}>
      {STATUSES.map((status) => {
        const rawColumnTasks = tasks.filter((task) => task.status === status);
        const columnTasks = sortTasks(rawColumnTasks, columnSort[status]);
        const isDropActive = dropTarget === status;

        return (
          <div
            key={status}
            className={`kanban-column flex flex-col border rounded-2xl p-3.5 gap-3 transition-all ${
              isDropActive ? 'is-drop-target border-primary ring-2 ring-primary/25' : 'border-outline-variant/50'
            }`}
            aria-label={t(status)}
            onDragOver={(event) => {
              if (canEdit) {
                event.preventDefault();
                event.dataTransfer.dropEffect = 'move';
                setDropTarget(status);
                if (dropIndex === null) {
                  setDropIndex(columnTasks.length);
                }
              }
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node)) {
                setDropTarget(null);
                setDropIndex(null);
              }
            }}
            onDrop={(event) => {
              event.preventDefault();
              const taskId = event.dataTransfer.getData('application/x-collabcanvas-task');
              const draggedTask = tasks.find((task) => task.id === taskId);
              if (canEdit && draggedTask) {
                const defaultColumnTasks = rawColumnTasks;
                const oldDefaultIdx = defaultColumnTasks.findIndex((t) => t.id === taskId);
                const rawDropIdx = dropIndex ?? columnTasks.length;

                // Map visual column position (even if temporarily sorted) to desired peers order
                const peers = columnTasks.filter((t) => t.id !== taskId);
                const visualOldIdx = columnTasks.findIndex((t) => t.id === taskId);
                const isSameColumn = draggedTask.status === status;
                const adjustedIdx =
                  isSameColumn && visualOldIdx >= 0 && visualOldIdx < rawDropIdx
                    ? Math.max(0, rawDropIdx - 1)
                    : Math.min(rawDropIdx, peers.length);

                if (isSameColumn && columnSort[status] === 'default' && adjustedIdx === oldDefaultIdx) {
                  setDropTarget(null);
                  setDropIndex(null);
                  setDraggingTaskId(null);
                  return;
                }

                const orderedIds = [...peers.map((t) => t.id)];
                orderedIds.splice(adjustedIdx, 0, taskId);

                if (columnSort[status] !== 'default') {
                  setColumnSort((prev) => ({ ...prev, [status]: 'default' }));
                }
                onMoveTask(taskId, status, orderedIds);
                setRecentlyMovedTaskId(taskId);
                if (movedTimerRef.current) window.clearTimeout(movedTimerRef.current);
                movedTimerRef.current = window.setTimeout(() => {
                  setRecentlyMovedTaskId(null);
                }, 2800);
                setTimeout(() => {
                  const cardEl = document.querySelector(`[data-task-id="${taskId}"]`);
                  cardEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                }, 60);
              }
              setDropTarget(null);
              setDropIndex(null);
              setDraggingTaskId(null);
            }}
          >
            {/* Column Header */}
            <div className="flex items-center justify-between px-1 pb-2.5 border-b border-outline-variant/30 relative">
              <div className="flex items-center gap-2">
                {status === 'TODO' && (
                  <span className="w-2.5 h-2.5 rounded-full border-2 border-slate-400" />
                )}
                {status === 'IN_PROGRESS' && (
                  <span className="w-2.5 h-2.5 rounded-full bg-primary ring-4 ring-primary/15" />
                )}
                {status === 'DONE' && (
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 ring-4 ring-emerald-500/15" />
                )}

                <h2 className="text-sm font-bold text-on-surface tracking-tight">{t(status)}</h2>

                <span
                  className={`px-2 py-0.5 rounded-full font-mono text-[11px] font-bold border tabular-nums ${
                    status === 'TODO'
                      ? 'cc-badge-neutral'
                      : status === 'IN_PROGRESS'
                      ? 'cc-badge-teal'
                      : 'cc-badge-done'
                  }`}
                >
                  {columnTasks.length}
                </span>
              </div>

              <div className="flex items-center gap-0.5">
                {canEdit && (
                  <button
                    type="button"
                    className="w-7 h-7 rounded-lg text-on-surface-variant hover:text-primary hover:bg-surface-container-high transition-all flex items-center justify-center"
                    title={t('addTask')}
                    onClick={() => openComposer(status)}
                  >
                    <Plus size={16} />
                  </button>
                )}

                <div className="relative">
                  <button
                    type="button"
                    className="w-7 h-7 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high transition-all flex items-center justify-center"
                    title="Tùy chọn cột"
                    onClick={() => setColumnMenuStatus(columnMenuStatus === status ? null : status)}
                  >
                    <MoreHorizontal size={16} />
                  </button>

                  {columnMenuStatus === status && (
                    <div
                      className="cc-floating-panel absolute right-0 top-full mt-1.5 z-50 w-48 p-1.5 rounded-xl bg-surface-container-high/95 backdrop-blur-md border border-outline-variant/60 shadow-xl flex flex-col gap-0.5 text-xs"
                      onMouseLeave={() => setColumnMenuStatus(null)}
                    >
                      <button
                        type="button"
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-surface-container hover:text-primary transition-colors flex items-center gap-2 text-on-surface"
                        onClick={() => {
                          setColumnSort((prev) => ({ ...prev, [status]: 'due' }));
                          setColumnMenuStatus(null);
                        }}
                      >
                        <ArrowUpDown size={14} className="text-on-surface-variant" />
                        <span>Sắp xếp theo hạn chót</span>
                      </button>
                      <button
                        type="button"
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-surface-container hover:text-primary transition-colors flex items-center gap-2 text-on-surface"
                        onClick={() => {
                          setColumnSort((prev) => ({ ...prev, [status]: 'priority' }));
                          setColumnMenuStatus(null);
                        }}
                      >
                        <Flag size={14} className="text-on-surface-variant" />
                        <span>Sắp xếp theo ưu tiên</span>
                      </button>
                      <button
                        type="button"
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-surface-container text-on-surface-variant hover:text-on-surface transition-colors flex items-center gap-2"
                        onClick={() => {
                          setColumnSort((prev) => ({ ...prev, [status]: 'default' }));
                          setColumnMenuStatus(null);
                        }}
                      >
                        <RotateCcw size={14} />
                        <span>Mặc định ban đầu</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Cards Stack */}
            <div className="flex flex-col gap-2.5 relative min-h-[40px]">
              {isDropActive && dropIndex === 0 && (
                <div className="kanban-drop-slot">
                  <ArrowDown size={15} className="animate-bounce" />
                  <span>Thả thẻ vào vị trí này</span>
                </div>
              )}
              {columnTasks.map((task, index) => {
                const blockers = blockedBy.get(task.id) || [];
                const priority = getPriorityInfo(task);
                const isBottleneck = isBottleneckTask(task, now);
                const isOverdue = Boolean(task.dueAt && new Date(task.dueAt).getTime() < now && task.status !== 'DONE');
                const isSelected = selectedTaskId === task.id;
                const cardSelectors = remoteSelections.filter((item) => item.taskId === task.id);
                const cardRemoteStyle = getRemoteSelectionStyle(cardSelectors);
                const isRecentlyMoved = recentlyMovedTaskId === task.id;
                const isCurrentlyDragging = draggingTaskId === task.id;
                const taskCode = `#TK-${task.id.slice(-4).toUpperCase() || index + 1}`;

                const checklistTotal = task.checklist?.length || 0;
                const checklistDone = task.checklist?.filter((i) => i.isDone).length || 0;
                const checklistPercent = checklistTotal
                  ? Math.round((checklistDone / checklistTotal) * 100)
                  : task.status === 'DONE'
                  ? 100
                  : 0;

                const bottleneckTooltip = task.blockedReason && isOverdue
                  ? `Điểm nghẽn: Vừa quá hạn (${new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', { day: '2-digit', month: '2-digit' }).format(new Date(task.dueAt!))}) vừa có vướng mắc: ${task.blockedReason}`
                  : isOverdue
                  ? `Điểm nghẽn: Công việc đã quá hạn chót (${new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(task.dueAt!))}) mà chưa hoàn thành`
                  : task.blockedReason
                  ? `Điểm nghẽn: Vướng mắc - ${task.blockedReason}`
                  : 'Công việc này đang là điểm nghẽn của luồng tiến độ';

                return (
                  <Fragment key={task.id}>
                    <div
                      data-task-id={task.id}
                      style={cardRemoteStyle}
                      data-remote-selectors={cardSelectors.length ? cardSelectors.map((item) => item.displayName).join(', ') : undefined}
                      draggable={canEdit}
                      onClick={() => onSelectTask(task.id)}
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = 'move';
                        event.dataTransfer.setData('application/x-collabcanvas-task', task.id);
                        setDraggingTaskId(task.id);
                      }}
                      onDragEnd={() => {
                        setDropTarget(null);
                        setDropIndex(null);
                        setDraggingTaskId(null);
                      }}
                      onDragOver={(event) => {
                        if (canEdit) {
                          event.preventDefault();
                          event.stopPropagation();
                          const rect = event.currentTarget.getBoundingClientRect();
                          const midY = rect.top + rect.height / 2;
                          const targetIdx = event.clientY < midY ? index : index + 1;
                          setDropTarget(status);
                          setDropIndex(targetIdx);
                        }
                      }}
                      className={`kanban-card group border hover:border-primary/50 rounded-xl flex flex-col transition-all duration-200 cursor-grab active:cursor-grabbing relative ${
                        isRecentlyMoved
                          ? 'kanban-card-landed'
                          : isSelected
                          ? 'border-primary ring-2 ring-primary/30'
                          : isBottleneck
                          ? 'border-rose-500/50'
                          : task.status === 'DONE'
                          ? 'border-emerald-500/30'
                          : 'border-outline-variant/50'
                      } ${cardSelectors.length ? 'has-remote-selection' : ''} ${isCurrentlyDragging ? 'opacity-35 scale-[0.98] ring-2 ring-primary/30 pointer-events-none' : ''}`}
                    >
                      {cardSelectors.length > 0 && (
                        <div className="flex items-center justify-start -mt-1 -mb-1">
                          <RemoteSelectionTag selectors={cardSelectors} variant="inline" />
                        </div>
                      )}
                      {/* Header Badges */}
                      <div className="flex items-center justify-between gap-2 w-full">
                        {isRecentlyMoved ? (
                          <span className="kanban-moved-badge px-2 py-0.5 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1.5 transition-all">
                            <CheckCircle2 size={12} />
                            <span>Vừa chuyển sang</span>
                          </span>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold inline-flex items-center gap-1.5 ${priority.badgeClass}`}
                          >
                            {priority.isDone ? (
                              <CheckCircle2 size={12} />
                            ) : (
                              <span className={`w-1.5 h-1.5 rounded-full ${priority.dotClass}`} />
                            )}
                            <span>{priority.label}</span>
                          </span>
                        )}

                        <div className="flex items-center gap-1.5 font-mono text-[11px]">
                          {isBottleneck && (
                            <span
                              className="cc-badge-danger px-1.5 py-0.5 rounded border text-[10px] font-bold inline-flex items-center gap-1 cursor-help"
                              title={bottleneckTooltip}
                            >
                              <AlertTriangle size={11} />
                              <span>Nghẽn</span>
                            </span>
                          )}
                          <span className="text-on-surface-variant/80">{taskCode}</span>
                        </div>
                      </div>

                      {/* Title & Description */}
                      <div className="w-full">
                        <h3 className="font-bold text-on-surface group-hover:text-primary transition-colors flex items-center justify-between gap-2">
                          <span>{task.title}</span>
                        </h3>
                        {task.description && (
                          <p className="kanban-card-description line-clamp-2">
                            {task.description}
                          </p>
                        )}
                        {(task.labelIds ?? []).length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {(task.labelIds ?? []).map((lid) => {
                              const lbl = labels.find((item) => item.id === lid);
                              if (!lbl) return null;
                              const palette = LABEL_COLOR_PALETTE[lbl.color] ?? LABEL_COLOR_PALETTE.teal;
                              return (
                                <span
                                  key={lbl.id}
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold ${palette.badge}`}
                                >
                                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${palette.dot}`} />
                                  <span className="truncate max-w-[120px]">{lbl.name}</span>
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Checklists / Subtasks Progress Bar */}
                      {checklistTotal > 0 ? (
                        <div className="space-y-1.5 w-full">
                          <div className="flex items-center justify-between text-[11px] gap-2">
                            <span className="text-on-surface-variant flex items-center gap-1.5 min-w-0">
                              <ListChecks size={13} className="text-primary shrink-0" />
                              <span className="truncate">{checklistDone === checklistTotal ? 'Toàn bộ nhiệm vụ đã xong' : `${checklistDone}/${checklistTotal} mục hoàn tất`}</span>
                            </span>
                            <span className="text-on-surface font-mono font-semibold shrink-0 tabular-nums">{checklistPercent}%</span>
                          </div>
                          <div className="w-full bg-surface-container-highest h-1.5 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${
                                task.status === 'DONE' ? 'bg-emerald-500' : 'bg-primary'
                              }`}
                              style={{ width: `${checklistPercent}%` }}
                            />
                          </div>
                        </div>
                      ) : null}

                      {/* BLOCKER / DEPENDENCY INTERACTIVE POPOVER */}
                      {(blockers.length > 0 || task.blockedReason) && (
                        <div className="flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
                          {blockers.length > 0 && (
                            <div className="relative">
                              <button
                                type="button"
                                className="cc-badge-warn flex items-center gap-1.5 px-2.5 py-1 rounded-lg border hover:brightness-95 text-[11px] font-semibold transition-all"
                                onClick={() =>
                                  setActiveBlockerPopoverId(
                                    activeBlockerPopoverId === task.id ? null : task.id
                                  )
                                }
                                title="Bấm để xem danh sách các công việc đang cản trở thẻ này"
                              >
                                <Lock size={12} />
                                <span>Chờ {blockers.length} việc</span>
                                {activeBlockerPopoverId === task.id ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                              </button>

                              {/* Floating Popover on Click */}
                              {activeBlockerPopoverId === task.id && (
                                <div
                                  className="cc-floating-panel absolute left-0 bottom-full mb-2 z-50 w-72 p-3 rounded-xl bg-surface-container-high/95 backdrop-blur-md border border-outline-variant/60 shadow-2xl flex flex-col gap-2"
                                  role="dialog"
                                >
                                  <div className="flex items-center justify-between pb-1.5 border-b border-outline-variant/40">
                                    <div className="flex items-center gap-1.5 text-xs font-bold text-on-surface">
                                      <Lock size={13} className="text-amber-500" />
                                      <span>Bị chặn bởi {blockers.length} công việc:</span>
                                    </div>
                                    <button
                                      type="button"
                                      className="text-on-surface-variant hover:text-on-surface p-0.5 rounded transition-colors"
                                      onClick={() => setActiveBlockerPopoverId(null)}
                                    >
                                      <X size={14} />
                                    </button>
                                  </div>

                                  <div className="flex flex-col gap-1.5 max-h-48 overflow-y-auto pr-1">
                                    {blockers.map((blocker) => (
                                      <div
                                        key={blocker.id}
                                        className="flex items-center justify-between gap-2 p-1.5 rounded-lg bg-surface-container hover:bg-surface-container-high border border-outline-variant/40 hover:border-primary/40 transition-all cursor-pointer group/blocker"
                                        onClick={() => {
                                          setActiveBlockerPopoverId(null);
                                          onSelectTask(blocker.id);
                                        }}
                                        title={`Nhấp để chuyển đến: ${blocker.title}`}
                                      >
                                        <div className="flex items-center gap-2 min-w-0">
                                          <span
                                            className={`w-2 h-2 rounded-full shrink-0 ${
                                              blocker.status === 'DONE'
                                                ? 'bg-emerald-500'
                                                : blocker.status === 'IN_PROGRESS'
                                                ? 'bg-primary'
                                                : 'bg-slate-400'
                                            }`}
                                          />
                                          <span className="text-xs font-medium text-on-surface group-hover/blocker:text-primary truncate">
                                            {blocker.title}
                                          </span>
                                        </div>
                                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-container-highest text-on-surface-variant font-mono shrink-0">
                                          {blocker.status === 'DONE'
                                            ? 'Xong'
                                            : blocker.status === 'IN_PROGRESS'
                                            ? 'Đang làm'
                                            : 'Cần làm'}
                                        </span>
                                      </div>
                                    ))}
                                  </div>

                                  <div className="pt-1.5 border-t border-outline-variant/30 flex items-center justify-between text-[10px] text-on-surface-variant">
                                    <span>Bấm thẻ để xem chi tiết</span>
                                    <span className="text-primary font-semibold">Chi tiết →</span>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                          {task.blockedReason && (
                            <div
                              className="kanban-block-reason cc-badge-danger flex items-center gap-1.5 px-2 py-1 rounded-md border text-[11px] font-medium"
                              title={task.blockedReason}
                            >
                              <AlertTriangle size={12} className="shrink-0" />
                              <span className="truncate max-w-[190px]">{task.blockedReason}</span>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Footer: Due date, Canvas bridge & Assignee Avatar */}
                      <div className="pt-2.5 border-t border-outline-variant/25 flex flex-wrap items-center justify-between gap-2 text-xs text-on-surface-variant">
                        <div className="flex items-center gap-2.5 text-[11px]">
                          {task.dueAt ? (
                            <span
                              className={`inline-flex items-center gap-1.5 ${
                                isOverdue
                                  ? 'cc-badge-danger font-semibold px-1.5 py-0.5 rounded border'
                                  : 'text-on-surface-variant font-medium'
                              }`}
                              title={
                                isOverdue
                                  ? `Đã quá hạn: ${new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(task.dueAt))}`
                                  : 'Hạn chót'
                              }
                            >
                              {isOverdue ? <Clock size={12} /> : <Calendar size={12} className="text-primary" />}
                              {new Intl.DateTimeFormat(locale === 'vi' ? 'vi-VN' : 'en-US', {
                                day: '2-digit',
                                month: '2-digit',
                              }).format(new Date(task.dueAt))}
                              {isOverdue && <span className="text-[9px] uppercase font-bold tracking-tight">Trễ</span>}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-on-surface-variant/55" title="Chưa có hạn chót">
                              <Calendar size={12} />
                              <span>--</span>
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2 ml-auto">
                          {renderCanvasBridgeButton(task, 'card')}

                          {/* Multiple Assignees Avatar Stack */}
                          <div className="flex -space-x-1.5 items-center">
                            {task.assigneeIds && task.assigneeIds.length > 0 ? (
                              task.assigneeIds.slice(0, 3).map((id) => {
                                const member = members.find((item) => item.id === id);
                                const initials = (member?.displayName ?? '?').slice(0, 2).toUpperCase();
                                return (
                                  <div
                                    key={id}
                                    className="w-6 h-6 rounded-full bg-primary/15 text-primary border border-primary/30 flex items-center justify-center font-bold text-[10px] ring-2 ring-surface-container-low"
                                    title={`Phụ trách: ${member?.displayName ?? id}`}
                                  >
                                    {initials}
                                  </div>
                                );
                              })
                            ) : (
                              <div
                                className="w-6 h-6 rounded-full bg-surface-container-highest text-on-surface-variant/65 flex items-center justify-center font-medium text-[10px] ring-2 ring-surface-container-low"
                                title="Chưa phân công"
                              >
                                --
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                    {isDropActive && dropIndex === index + 1 && (
                      <div className="kanban-drop-slot">
                        <ArrowDown size={15} className="animate-bounce" />
                        <span>Thả thẻ vào vị trí này</span>
                      </div>
                    )}
                  </Fragment>
                );
              })}
              {isDropActive && columnTasks.length === 0 && (
                <div className="kanban-drop-slot">
                  <ArrowDown size={15} className="animate-bounce" />
                  <span>Thả thẻ vào cột {t(status)}</span>
                </div>
              )}

              {/* Empty Column Drop Zone Placeholder */}
              {columnTasks.length === 0 && composerStatus !== status && (
                <div className="border border-dashed border-outline-variant/50 rounded-xl p-5 flex flex-col items-center justify-center text-center gap-2 transition-all bg-surface-container-low/40">
                  <div className="w-8 h-8 rounded-lg bg-surface-container-highest/70 flex items-center justify-center text-on-surface-variant">
                    {status === 'DONE' ? (
                      <CheckCircle2 size={17} className="text-emerald-500" />
                    ) : status === 'IN_PROGRESS' ? (
                      <Play size={16} className="text-primary" />
                    ) : (
                      <Inbox size={17} />
                    )}
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-xs font-semibold text-on-surface">Kéo thả thẻ vào đây</span>
                    <span className="text-[11px] text-on-surface-variant">
                      {status === 'DONE'
                        ? 'để đánh dấu hoàn tất công việc'
                        : status === 'IN_PROGRESS'
                        ? 'để bắt đầu thực hiện'
                        : 'để đưa vào hàng đợi'}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Quick Task Composer Form */}
            {composerStatus === status ? (
              <form
                className="kanban-task-composer bg-surface-container-low border border-primary/50 rounded-xl p-3 flex flex-col gap-2.5 shadow-md"
                noValidate
                onSubmit={async (event) => {
                  event.preventDefault();
                  const title = draftTitle.trim();
                  if (!title) {
                    setComposerError('required');
                    return;
                  }
                  setSubmitting(true);
                  try {
                    const created = await onCreateTask(status, title);
                    if (created) closeComposer();
                    else setComposerError('save');
                  } finally {
                    setSubmitting(false);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && !submitting) {
                    event.preventDefault();
                    closeComposer();
                  }
                }}
              >
                <input
                  key={status}
                  autoFocus
                  aria-label={t('title')}
                  placeholder="Nhập tiêu đề công việc..."
                  value={draftTitle}
                  maxLength={200}
                  disabled={!canEdit || submitting}
                  onChange={(event) => {
                    setDraftTitle(event.target.value);
                    setComposerError(null);
                  }}
                  className="w-full bg-surface-container border border-outline-variant/60 rounded-lg px-3 py-2 text-xs text-on-surface placeholder:text-on-surface-variant/60 focus:outline-none focus:border-primary focus:ring-1 focus:ring-primary/30 transition-all"
                />
                {composerError && (
                  <span className="text-[11px] text-error font-medium">
                    {t(composerError === 'required' ? 'taskTitleRequired' : 'saveFailed')}
                  </span>
                )}
                <div className="flex items-center justify-end gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={closeComposer}
                    className="px-3 py-1.5 rounded-lg text-on-surface-variant hover:text-on-surface hover:bg-surface-container-high text-xs font-semibold transition-all"
                  >
                    Hủy
                  </button>
                  <button
                    type="submit"
                    disabled={!canEdit || submitting}
                    className="px-3.5 py-1.5 rounded-lg bg-primary hover:brightness-105 text-on-primary font-bold text-xs shadow-sm active:scale-95 transition-all flex items-center gap-1.5 disabled:opacity-50"
                  >
                    <Plus size={14} strokeWidth={2.5} />
                    <span>{submitting ? 'Đang tạo...' : 'Thêm thẻ'}</span>
                  </button>
                </div>
              </form>
            ) : (
              canEdit && (
                <button
                  type="button"
                  className="w-full py-2 rounded-xl border border-dashed border-outline-variant/50 hover:border-primary/50 hover:bg-primary/5 text-xs font-semibold text-on-surface-variant hover:text-primary flex items-center justify-center gap-1.5 transition-all"
                  onClick={() => openComposer(status)}
                >
                  <Plus size={15} />
                  <span>Thêm công việc vào {t(status)}</span>
                </button>
              )
            )}
          </div>
        );
      })}
    </div>
  );
}
