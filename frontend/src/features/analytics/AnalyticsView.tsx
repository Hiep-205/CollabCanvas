import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Download,
  Flag,
  Layers,
  Tag,
  Users,
} from 'lucide-react';
import { usePreferences } from '../../app/Preferences';
import { isBottleneckTask } from '../canvas/relationships';
import type { WorkspaceMember } from '../tasks/api';
import { LABEL_COLOR_PALETTE, type Task, type WorkspaceLabel } from '../tasks/model';
import { exportTasksToCsv } from './exportTasksCsv';

type Props = {
  workspaceName: string;
  tasks: Task[];
  members: WorkspaceMember[];
  labels: WorkspaceLabel[];
  now: number;
  onSelectTask?: (taskId: string) => void;
};

export default function AnalyticsView({
  workspaceName,
  tasks,
  members,
  labels,
  now,
  onSelectTask,
}: Props) {
  const { locale, t } = usePreferences();

  const total = tasks.length;
  const doneCount = tasks.filter((item) => item.status === 'DONE').length;
  const inProgressCount = tasks.filter((item) => item.status === 'IN_PROGRESS').length;
  const todoCount = tasks.filter((item) => item.status === 'TODO').length;
  const overdueTasks = tasks.filter(
    (item) => item.status !== 'DONE' && item.dueAt && new Date(item.dueAt).getTime() < now,
  );
  const bottleneckTasks = tasks.filter((item) => isBottleneckTask(item, now));
  const completionRate = total > 0 ? Math.round((doneCount / total) * 100) : 0;

  const highCount = tasks.filter((item) => item.priority === 'high').length;
  const lowCount = tasks.filter((item) => item.priority === 'low').length;
  const normalCount = total - highCount - lowCount;

  const pct = (count: number) => (total > 0 ? Math.round((count / total) * 100) : 0);

  const memberStats = members
    .filter((m) => m.role !== 'viewer')
    .map((member) => {
      const assigned = tasks.filter((task) => task.assigneeIds?.includes(member.id));
      const completed = assigned.filter((task) => task.status === 'DONE').length;
      const open = assigned.length - completed;
      const overdue = assigned.filter(
        (task) => task.status !== 'DONE' && task.dueAt && new Date(task.dueAt).getTime() < now,
      ).length;
      return { member, total: assigned.length, completed, open, overdue };
    })
    .sort((a, b) => b.total - a.total);

  const unassignedCount = tasks.filter((task) => !task.assigneeIds || task.assigneeIds.length === 0).length;

  return (
    <section aria-label={t('analytics')} className="flex flex-col gap-6 text-on-surface">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <span className="w-11 h-11 rounded-2xl bg-primary/15 border border-primary/30 text-primary flex items-center justify-center shrink-0">
            <BarChart3 size={22} />
          </span>
          <div>
            <h1 className="text-xl md:text-2xl font-extrabold tracking-tight text-on-surface">
              {t('analyticsTitle')}
            </h1>
            <p className="mt-1 text-xs md:text-sm text-on-surface-variant max-w-2xl">
              {t('analyticsSubtitle')}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() =>
            exportTasksToCsv({
              tasks,
              members,
              labels,
              workspaceName,
              locale,
            })
          }
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-on-primary font-bold text-xs shadow-sm hover:brightness-105 active:scale-95 transition-all cursor-pointer"
        >
          <Download size={15} />
          <span>{t('exportTasksCsv')}</span>
        </button>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-surface-container-low border border-outline-variant/45 flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs font-semibold text-on-surface-variant">
            <span>{t('analyticsCompletionRate')}</span>
            <CheckCircle2 size={16} className="text-emerald-500" />
          </div>
          <div className="flex items-baseline gap-2">
            <strong className="text-2xl font-extrabold tabular-nums text-on-surface">
              {completionRate}%
            </strong>
            <span className="text-xs text-on-surface-variant tabular-nums">
              ({doneCount}/{total})
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-surface-container-highest overflow-hidden mt-1">
            <div className="h-full bg-emerald-500 rounded-full transition-all" style={{ width: `${completionRate}%` }} />
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-surface-container-low border border-outline-variant/45 flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs font-semibold text-on-surface-variant">
            <span>{t('analyticsActiveTasks')}</span>
            <Layers size={16} className="text-primary" />
          </div>
          <strong className="text-2xl font-extrabold tabular-nums text-on-surface">
            {inProgressCount}
          </strong>
          <span className="text-[11px] text-on-surface-variant">
            {t('TODO')}: {todoCount} · {t('DONE')}: {doneCount}
          </span>
        </div>

        <div
          className={`p-5 rounded-2xl bg-surface-container-low border flex flex-col gap-2 ${
            overdueTasks.length > 0 ? 'border-error/45' : 'border-outline-variant/45'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-on-surface-variant">
            <span>{t('analyticsOverdueTasks')}</span>
            <Clock size={16} className={overdueTasks.length > 0 ? 'text-error' : 'text-on-surface-variant'} />
          </div>
          <strong
            className={`text-2xl font-extrabold tabular-nums ${
              overdueTasks.length > 0 ? 'text-error' : 'text-on-surface'
            }`}
          >
            {overdueTasks.length}
          </strong>
          <span className="text-[11px] text-on-surface-variant">
            {pct(overdueTasks.length)}% {t('tasksCount')}
          </span>
        </div>

        <div
          className={`p-5 rounded-2xl bg-surface-container-low border flex flex-col gap-2 ${
            bottleneckTasks.length > 0 ? 'border-amber-500/45' : 'border-outline-variant/45'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-on-surface-variant">
            <span>{t('analyticsBottlenecks')}</span>
            <AlertTriangle size={16} className="text-amber-500" />
          </div>
          <strong className="text-2xl font-extrabold tabular-nums text-on-surface">
            {bottleneckTasks.length}
          </strong>
          <span className="text-[11px] text-on-surface-variant">
            {bottleneckTasks.slice(0, 1).map((b) => b.title)[0] ?? '—'}
          </span>
        </div>
      </div>

      {/* Distribution Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Status & Priority */}
        <div className="p-5 rounded-2xl bg-surface-container-low border border-outline-variant/45 flex flex-col gap-5">
          <div>
            <h2 className="text-sm font-bold text-on-surface flex items-center gap-2 mb-3">
              <Layers size={15} className="text-primary" />
              <span>{t('analyticsByStatus')}</span>
            </h2>
            <div className="flex flex-col gap-2.5 text-xs">
              {[
                { label: t('TODO'), count: todoCount, bar: 'bg-slate-400' },
                { label: t('IN_PROGRESS'), count: inProgressCount, bar: 'bg-primary' },
                { label: t('DONE'), count: doneCount, bar: 'bg-emerald-500' },
              ].map((row) => (
                <div key={row.label} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between font-medium">
                    <span>{row.label}</span>
                    <span className="font-mono tabular-nums text-on-surface-variant">
                      {row.count} ({pct(row.count)}%)
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-surface-container-highest overflow-hidden">
                    <div className={`h-full rounded-full ${row.bar}`} style={{ width: `${pct(row.count)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-outline-variant/30">
            <h2 className="text-sm font-bold text-on-surface flex items-center gap-2 mb-3">
              <Flag size={15} className="text-amber-500" />
              <span>{t('analyticsByPriority')}</span>
            </h2>
            <div className="flex flex-col gap-2.5 text-xs">
              {[
                { label: t('highPriority'), count: highCount, bar: 'bg-rose-500' },
                { label: t('normalPriority'), count: normalCount, bar: 'bg-amber-500' },
                { label: t('lowPriority'), count: lowCount, bar: 'bg-teal-500' },
              ].map((row) => (
                <div key={row.label} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between font-medium">
                    <span>{row.label}</span>
                    <span className="font-mono tabular-nums text-on-surface-variant">
                      {row.count} ({pct(row.count)}%)
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-surface-container-highest overflow-hidden">
                    <div className={`h-full rounded-full ${row.bar}`} style={{ width: `${pct(row.count)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Team Workload & Labels */}
        <div className="p-5 rounded-2xl bg-surface-container-low border border-outline-variant/45 flex flex-col gap-5">
          <div>
            <h2 className="text-sm font-bold text-on-surface flex items-center gap-2 mb-3">
              <Users size={15} className="text-secondary" />
              <span>{t('analyticsMemberWorkload')}</span>
            </h2>
            <div className="flex flex-col gap-2.5 text-xs">
              {memberStats.map(({ member, total: mTotal, completed, open, overdue }) => {
                const ratio = total > 0 ? Math.min(100, Math.round((mTotal / total) * 100)) : 0;
                return (
                  <div key={member.id} className="p-2.5 rounded-xl bg-surface-container border border-outline-variant/35 flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-on-surface truncate">{member.displayName}</span>
                      <span className="font-mono text-[11px] text-on-surface-variant shrink-0">
                        {open} {t('IN_PROGRESS').toLowerCase()} · {completed} {t('DONE').toLowerCase()}
                        {overdue > 0 ? ` · ${overdue} ${t('overdue').toLowerCase()}` : ''}
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-surface-container-highest overflow-hidden">
                      <div className="h-full bg-primary rounded-full" style={{ width: `${ratio}%` }} />
                    </div>
                  </div>
                );
              })}
              <div className="flex items-center justify-between text-xs text-on-surface-variant px-1">
                <span>{t('unassigned')}</span>
                <span className="font-mono font-semibold">{unassignedCount}</span>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-outline-variant/30">
            <h2 className="text-sm font-bold text-on-surface flex items-center gap-2 mb-3">
              <Tag size={15} className="text-primary" />
              <span>{t('analyticsByLabel')}</span>
            </h2>
            {labels.length === 0 ? (
              <p className="text-xs text-on-surface-variant">{t('noLabelsYet')}</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {labels.map((label) => {
                  const count = tasks.filter((item) => item.labelIds?.includes(label.id)).length;
                  const palette = LABEL_COLOR_PALETTE[label.color] ?? LABEL_COLOR_PALETTE.teal;
                  return (
                    <span
                      key={label.id}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-bold ${palette.badge}`}
                    >
                      <span className={`w-2 h-2 rounded-full ${palette.dot}`} />
                      <span>{label.name}</span>
                      <span className="font-mono opacity-80">({count})</span>
                    </span>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottleneck Action Table */}
      {bottleneckTasks.length > 0 && onSelectTask && (
        <div className="p-5 rounded-2xl bg-surface-container-low border border-error/35 flex flex-col gap-3">
          <h2 className="text-sm font-bold text-on-surface flex items-center gap-2">
            <AlertTriangle size={16} className="text-error" />
            <span>
              {t('analyticsBottlenecks')} ({bottleneckTasks.length})
            </span>
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            {bottleneckTasks.map((task) => (
              <button
                key={task.id}
                type="button"
                onClick={() => onSelectTask(task.id)}
                className="p-3 rounded-xl bg-surface-container hover:bg-surface-container-high border border-outline-variant/40 text-left flex items-center justify-between gap-3 transition-colors"
              >
                <div className="min-w-0">
                  <strong className="block text-xs font-bold text-on-surface truncate">{task.title}</strong>
                  <span className="block text-[11px] text-error truncate mt-0.5">
                    {task.blockedReason || t('overdue')}
                  </span>
                </div>
                <span className="text-[11px] font-semibold text-primary shrink-0">{t('activityOpenTask')} →</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
