import { ChevronLeft, ChevronRight, Plus, User as UserIcon, X } from 'lucide-react';
import { useState } from 'react';
import { usePreferences } from '../../app/Preferences';
import type { WorkspaceMember } from '../tasks/api';
import { addLocalDays, localDateKey, startOfWeek } from '../tasks/dates';
import { LABEL_COLOR_PALETTE, type Task, type WorkspaceLabel } from '../tasks/model';

type Props = {
  tasks: Task[];
  members?: WorkspaceMember[];
  labels?: WorkspaceLabel[];
  canEdit?: boolean;
  now: number;
  onSelectTask: (id: string) => void;
  onQuickCreateTask?: (title: string, dueAt: string) => Promise<boolean>;
  onRescheduleTask?: (taskId: string, dueAt: string | null) => Promise<boolean>;
};

export function TaskCalendar({
  tasks,
  members = [],
  labels = [],
  canEdit = false,
  now,
  onSelectTask,
  onQuickCreateTask,
  onRescheduleTask,
}: Props) {
  const { locale, t } = usePreferences();
  const [anchor, setAnchor] = useState(() => new Date(now));
  const [mode, setMode] = useState<'month' | 'week'>('month');
  const [assigneeFilter, setAssigneeFilter] = useState('');
  const [quickCreateDay, setQuickCreateDay] = useState<string | null>(null);
  const [quickTitle, setQuickTitle] = useState('');
  const [submittingQuick, setSubmittingQuick] = useState(false);
  const [dropDayKey, setDropDayKey] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  const monthStart = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const nextMonth = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1);
  const first = startOfWeek(mode === 'month' ? monthStart : anchor);
  const end = mode === 'week' ? addLocalDays(first, 7) : startOfWeek(addLocalDays(nextMonth, 6));
  const days: Date[] = [];
  for (let day = first; day < end; day = addLocalDays(day, 1)) days.push(day);
  const today = localDateKey(new Date(now));

  const scopedTasks = assigneeFilter
    ? tasks.filter((task) => task.assigneeIds?.includes(assigneeFilter))
    : tasks;

  const dayTasks = new Map<string, Task[]>();
  const undated = scopedTasks.filter((task) => !task.dueAt);
  for (const task of scopedTasks) {
    if (!task.dueAt) continue;
    const key = localDateKey(new Date(task.dueAt));
    const items = dayTasks.get(key) ?? [];
    items.push(task);
    dayTasks.set(key, items);
  }

  const monthLabel = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' });
  const dayLabel = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'short' });
  const weekLabel = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' });
  const weekday = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  const heading = mode === 'month' ? monthLabel.format(anchor) : weekLabel.formatRange(first, addLocalDays(end, -1));
  const isInPeriod = (day: Date) => mode === 'week' || (day >= monthStart && day < nextMonth);
  const agenda = days.filter((day) => isInPeriod(day) && dayTasks.has(localDateKey(day)));
  const canInteractiveEdit = Boolean(canEdit && (onQuickCreateTask || onRescheduleTask));

  function move(amount: number) {
    setAnchor((date) =>
      mode === 'week' ? addLocalDays(date, amount * 7) : new Date(date.getFullYear(), date.getMonth() + amount, 1),
    );
  }

  async function submitQuickCreate(dayKey: string) {
    const trimmed = quickTitle.trim();
    if (!trimmed || !onQuickCreateTask || submittingQuick) return;
    setSubmittingQuick(true);
    try {
      const iso = new Date(`${dayKey}T23:59:59`).toISOString();
      const ok = await onQuickCreateTask(trimmed, iso);
      if (ok) {
        setQuickTitle('');
        setQuickCreateDay(null);
      }
    } finally {
      setSubmittingQuick(false);
    }
  }

  async function handleDropOnDate(dayKey: string | null, taskId: string) {
    setDropDayKey(null);
    setDraggingId(null);
    if (!canEdit || !onRescheduleTask || !taskId) return;
    const targetIso = dayKey ? new Date(`${dayKey}T23:59:59`).toISOString() : null;
    const existing = tasks.find((item) => item.id === taskId);
    if (!existing) return;
    const existingKey = existing.dueAt ? localDateKey(new Date(existing.dueAt)) : null;
    if (existingKey === dayKey) return;
    await onRescheduleTask(taskId, targetIso);
  }

  function taskButton(task: Task) {
    const overdue = task.status !== 'DONE' && task.dueAt && new Date(task.dueAt).getTime() < now;
    const firstLabel = (task.labelIds ?? []).map((id) => labels.find((l) => l.id === id)).find(Boolean);
    const isDragging = draggingId === task.id;
    return (
      <button
        key={task.id}
        type="button"
        data-calendar-task-id={task.id}
        draggable={Boolean(canEdit && onRescheduleTask)}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('application/x-collabcanvas-calendar-task', task.id);
          setDraggingId(task.id);
        }}
        onDragEnd={() => {
          setDraggingId(null);
          setDropDayKey(null);
        }}
        onClick={() => onSelectTask(task.id)}
        title={task.title}
        className={`w-full min-w-0 rounded-md bg-surface-container px-2 py-1.5 text-left text-xs text-on-surface hover:bg-primary/15 border border-outline-variant/25 focus-visible:outline-2 focus-visible:outline-primary transition-all ${
          canEdit && onRescheduleTask ? 'cursor-grab active:cursor-grabbing' : ''
        } ${isDragging ? 'opacity-40 scale-95' : ''}`}
      >
        <span className="flex items-center gap-1.5 min-w-0">
          {firstLabel && (
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${LABEL_COLOR_PALETTE[firstLabel.color].dot}`}
            />
          )}
          <span className={`block truncate ${task.status === 'DONE' ? 'line-through opacity-70' : ''}`}>
            {task.title}
          </span>
        </span>
        {overdue && <span className="block text-[10px] font-semibold text-error">{t('myTasksOverdue')}</span>}
      </button>
    );
  }

  return (
    <section
      aria-labelledby="task-calendar-title"
      className="overflow-hidden rounded-2xl border border-outline-variant/40 bg-surface-container-low text-on-surface"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-outline-variant/40 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-label={t('calendarPrevious')}
            onClick={() => move(-1)}
            className="grid size-9 place-items-center rounded-lg hover:bg-surface-container"
          >
            <ChevronLeft size={17} />
          </button>
          <h2 id="task-calendar-title" aria-live="polite" className="text-sm font-semibold capitalize">
            {heading}
          </h2>
          <button
            type="button"
            aria-label={t('calendarNext')}
            onClick={() => move(1)}
            className="grid size-9 place-items-center rounded-lg hover:bg-surface-container"
          >
            <ChevronRight size={17} />
          </button>
          {canInteractiveEdit && (
            <span className="hidden lg:inline-block text-[11px] text-on-surface-variant ml-2">
              · {t('calendarDragHint')}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {members.length > 0 && (
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-outline-variant/40 bg-surface-container px-2.5 min-h-9">
              <UserIcon size={13} className="text-secondary shrink-0" />
              <select
                aria-label={t('allAssignees')}
                value={assigneeFilter}
                onChange={(e) => setAssigneeFilter(e.target.value)}
                className="bg-transparent text-xs text-on-surface outline-none cursor-pointer"
              >
                <option value="" className="bg-surface-container-low text-on-surface">
                  {t('allAssignees')}
                </option>
                {members.map((m) => (
                  <option key={m.id} value={m.id} className="bg-surface-container-low text-on-surface">
                    {m.displayName}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            onClick={() => setAnchor(new Date(now))}
            className="min-h-9 rounded-lg border border-outline-variant/40 px-3 hover:bg-surface-container"
          >
            {t('myTasksToday')}
          </button>
          <div role="group" aria-label={t('calendarPeriod')} className="flex rounded-lg border border-outline-variant/40 p-0.5">
            {(['month', 'week'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={mode === value}
                onClick={() => setMode(value)}
                className="min-h-8 rounded-md px-3 aria-pressed:bg-primary/15 aria-pressed:font-semibold aria-pressed:text-primary"
              >
                {t(value === 'month' ? 'calendarMonth' : 'calendarWeek')}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="hidden grid-cols-7 bg-outline-variant/30 gap-px md:grid">
        {days.slice(0, 7).map((day) => (
          <div key={localDateKey(day)} className="bg-surface-container px-2 py-2 text-xs font-semibold text-on-surface-variant">
            {weekday.format(day)}
          </div>
        ))}
        {days.map((day) => {
          const key = localDateKey(day);
          const inPeriod = isInPeriod(day);
          const isDropTarget = dropDayKey === key;
          const isQuickCreating = quickCreateDay === key;
          return (
            <div
              key={key}
              data-calendar-date={key}
              onDragOver={(event) => {
                if (canEdit && onRescheduleTask && inPeriod) {
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  if (dropDayKey !== key) setDropDayKey(key);
                }
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node) && dropDayKey === key) {
                  setDropDayKey(null);
                }
              }}
              onDrop={(event) => {
                if (!canEdit || !onRescheduleTask || !inPeriod) return;
                event.preventDefault();
                const taskId = event.dataTransfer.getData('application/x-collabcanvas-calendar-task');
                void handleDropOnDate(key, taskId);
              }}
              className={`group/day min-w-0 min-h-28 px-2 py-1.5 transition-colors ${
                inPeriod ? 'bg-surface-container-low' : 'bg-surface text-on-surface-variant'
              } ${isDropTarget ? 'ring-2 ring-inset ring-primary bg-primary/10' : ''}`}
            >
              <div className="mb-1 flex items-center justify-between gap-1">
                <time
                  dateTime={key}
                  aria-label={dayLabel.format(day)}
                  aria-current={key === today ? 'date' : undefined}
                  className={`inline-grid size-6 place-items-center rounded-full text-xs ${
                    key === today ? 'bg-primary font-bold text-on-primary' : ''
                  }`}
                >
                  {day.getDate()}
                </time>
                {inPeriod && canEdit && onQuickCreateTask && !isQuickCreating && (
                  <button
                    type="button"
                    aria-label={`${t('calendarQuickAdd')} ${key}`}
                    title={`${t('calendarQuickAdd')} ${key}`}
                    onClick={() => {
                      setQuickCreateDay(key);
                      setQuickTitle('');
                    }}
                    className="opacity-0 group-hover/day:opacity-100 focus:opacity-100 grid size-5 place-items-center rounded bg-surface-container hover:bg-primary hover:text-on-primary text-on-surface-variant transition-all"
                  >
                    <Plus size={12} />
                  </button>
                )}
              </div>
              {inPeriod && isQuickCreating && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void submitQuickCreate(key);
                  }}
                  className="mb-1.5 flex items-center gap-1"
                >
                  <input
                    autoFocus
                    type="text"
                    maxLength={200}
                    aria-label={t('calendarQuickPlaceholder')}
                    placeholder={t('calendarQuickPlaceholder')}
                    value={quickTitle}
                    onChange={(e) => setQuickTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setQuickCreateDay(null);
                        setQuickTitle('');
                      }
                    }}
                    className="min-w-0 flex-1 rounded border border-primary bg-surface-container px-1.5 py-1 text-[11px] text-on-surface outline-none"
                  />
                  <button
                    type="button"
                    aria-label={t('cancel')}
                    onClick={() => {
                      setQuickCreateDay(null);
                      setQuickTitle('');
                    }}
                    className="text-on-surface-variant hover:text-on-surface p-0.5"
                  >
                    <X size={12} />
                  </button>
                </form>
              )}
              {inPeriod && <div className="space-y-1">{dayTasks.get(key)?.map(taskButton)}</div>}
            </div>
          );
        })}
      </div>
      <div className="space-y-3 px-4 py-3 md:hidden">
        {agenda.map((day) => (
          <div key={localDateKey(day)}>
            <h3 className="mb-1 text-xs font-semibold capitalize">{dayLabel.format(day)}</h3>
            <div className="space-y-1">{dayTasks.get(localDateKey(day))?.map(taskButton)}</div>
          </div>
        ))}
      </div>
      {agenda.length === 0 && <p className="px-4 py-3 text-sm text-on-surface-variant">{t('calendarNoDeadlines')}</p>}
      <div
        data-calendar-date="none"
        onDragOver={(event) => {
          if (canEdit && onRescheduleTask) {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            if (dropDayKey !== 'none') setDropDayKey('none');
          }
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node) && dropDayKey === 'none') {
            setDropDayKey(null);
          }
        }}
        onDrop={(event) => {
          if (!canEdit || !onRescheduleTask) return;
          event.preventDefault();
          const taskId = event.dataTransfer.getData('application/x-collabcanvas-calendar-task');
          void handleDropOnDate(null, taskId);
        }}
        className={`border-t border-outline-variant/40 px-4 py-3 transition-colors ${
          dropDayKey === 'none' ? 'bg-primary/10 ring-2 ring-inset ring-primary' : ''
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold">
            {t('noDueDate')} <span className="ml-1 text-on-surface-variant">{undated.length}</span>
          </h3>
          {draggingId && canEdit && onRescheduleTask && (
            <span className="text-[11px] font-semibold text-primary">{t('calendarDropToClear')}</span>
          )}
        </div>
        {undated.length > 0 && <div className="mt-2 grid gap-1 sm:grid-cols-2 lg:grid-cols-3">{undated.map(taskButton)}</div>}
      </div>
    </section>
  );
}
