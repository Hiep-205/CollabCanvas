import { Activity, ArrowRight, ArrowUpRight, ListFilter, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { usePreferences } from '../../app/Preferences';
import type { WorkspaceMember } from '../tasks/api';
import type { Task } from '../tasks/model';
import { listActivity, type ActivityAction, type ActivityEvent } from './api';

type Props = {
  workspaceId: string;
  tasks: Task[];
  members?: WorkspaceMember[];
  onOpenTask?: (taskId: string) => void;
};

const actionKeys: Record<ActivityAction, Parameters<ReturnType<typeof usePreferences>['t']>[0]> = {
  task_created: 'activityTaskCreated',
  task_updated: 'activityTaskUpdated',
  task_status_changed: 'activityStatusChanged',
  task_assignees_changed: 'activityAssigneesChanged',
  checklist_changed: 'activityChecklistChanged',
  task_trashed: 'activityTaskTrashed',
  task_restored: 'activityTaskRestored',
  task_labels_changed: 'activityLabelsChanged',
  comment_created: 'activityCommentCreated',
  attachment_uploaded: 'activityAttachmentUploaded',
};

const ALL_ACTIONS = Object.keys(actionKeys) as ActivityAction[];
const statusKeys = { todo: 'TODO', in_progress: 'IN_PROGRESS', done: 'DONE' } as const;

export default function ActivityView({ workspaceId, tasks, members = [], onOpenTask }: Props) {
  const { locale, t } = usePreferences();
  const [taskId, setTaskId] = useState('');
  const [actorId, setActorId] = useState('');
  const [action, setAction] = useState('');
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [nextPage, setNextPage] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    let active = true;
    void listActivity(workspaceId, 1, {
      taskId: taskId || undefined,
      actorId: actorId || undefined,
      action: action || undefined,
    })
      .then((result) => {
        if (active) {
          setEvents(result.items);
          setNextPage(result.nextPage);
          setError(false);
        }
      })
      .catch(() => {
        if (active) setError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceId, taskId, actorId, action, reloadToken]);

  const taskOptions = useMemo(() => {
    const options = new Map(tasks.map((task) => [task.id, task.title]));
    for (const event of events) if (!options.has(event.taskId)) options.set(event.taskId, event.taskTitle);
    return [...options].sort((a, b) => a[1].localeCompare(b[1], locale));
  }, [tasks, events, locale]);

  const actorOptions = useMemo(() => {
    const options = new Map(members.map((m) => [m.id, m.displayName]));
    for (const event of events) if (!options.has(event.actorUserId)) options.set(event.actorUserId, event.actorName);
    return [...options].sort((a, b) => a[1].localeCompare(b[1], locale));
  }, [members, events, locale]);

  const loadMore = async () => {
    if (!nextPage || loading) return;
    setLoading(true);
    try {
      const result = await listActivity(workspaceId, nextPage, {
        taskId: taskId || undefined,
        actorId: actorId || undefined,
        action: action || undefined,
      });
      setEvents((current) => [...current, ...result.items]);
      setNextPage(result.nextPage);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  };

  const resetResults = () => {
    setEvents([]);
    setNextPage(null);
    setLoading(true);
  };

  return (
    <section className="activity-pane" aria-label={t('activity')}>
      <header className="activity-header">
        <span className="pane-heading-icon">
          <Activity size={23} />
        </span>
        <div>
          <h1>{t('activity')}</h1>
          <p>{t('activityDescription')}</p>
        </div>
      </header>

      <div className="activity-filter flex-wrap gap-2.5">
        <ListFilter size={17} />
        <label htmlFor="activity-task-filter">{t('activityFilterTask')}</label>
        <select
          id="activity-task-filter"
          value={taskId}
          onChange={(event) => {
            setTaskId(event.target.value);
            resetResults();
          }}
        >
          <option value="">{t('activityAllTasks')}</option>
          {taskOptions.map(([id, title]) => (
            <option key={id} value={id}>
              {title}
            </option>
          ))}
        </select>

        <label htmlFor="activity-actor-filter" className="sr-only">
          {t('activityFilterActor')}
        </label>
        <select
          id="activity-actor-filter"
          aria-label={t('activityFilterActor')}
          value={actorId}
          onChange={(event) => {
            setActorId(event.target.value);
            resetResults();
          }}
        >
          <option value="">{t('activityAllActors')}</option>
          {actorOptions.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>

        <label htmlFor="activity-action-filter" className="sr-only">
          {t('activityFilterAction')}
        </label>
        <select
          id="activity-action-filter"
          aria-label={t('activityFilterAction')}
          value={action}
          onChange={(event) => {
            setAction(event.target.value);
            resetResults();
          }}
        >
          <option value="">{t('activityAllActions')}</option>
          {ALL_ACTIONS.map((act) => (
            <option key={act} value={act}>
              {t(actionKeys[act])}
            </option>
          ))}
        </select>

        {(taskId || actorId || action) && (
          <button
            type="button"
            onClick={() => {
              setTaskId('');
              setActorId('');
              setAction('');
              resetResults();
            }}
            className="px-2.5 py-1 rounded-lg text-xs font-semibold text-primary hover:bg-primary/10 transition-colors"
          >
            {t('navClearFilters')}
          </button>
        )}

        <button
          type="button"
          className="icon-button"
          title={t('retry')}
          aria-label={t('retry')}
          onClick={() => {
            setLoading(true);
            setReloadToken((value) => value + 1);
          }}
        >
          <RotateCcw size={16} />
        </button>
      </div>

      {error && (
        <div className="activity-message" role="alert">
          {t('activityLoadFailed')}{' '}
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setReloadToken((value) => value + 1);
            }}
          >
            {t('retry')}
          </button>
        </div>
      )}
      {loading && events.length === 0 && (
        <p className="activity-message" role="status">
          {t('loading')}
        </p>
      )}
      {!loading && !error && events.length === 0 && <p className="activity-message">{t('activityEmpty')}</p>}

      <ol className="activity-list">
        {events.map((event) => {
          const taskStillActive = tasks.some((item) => item.id === event.taskId);
          return (
            <li key={event.id} className="activity-row">
              <span className="activity-marker" aria-hidden="true" />
              <div className="activity-content">
                <div className="activity-primary">
                  <strong>{event.actorName}</strong>
                  <span>{t(actionKeys[event.action] ?? 'activityTaskUpdated')}</span>
                  <button
                    type="button"
                    className="activity-task-link"
                    onClick={() => {
                      setTaskId(event.taskId);
                      resetResults();
                    }}
                    title={t('activityFilterTask')}
                  >
                    {event.taskTitle}
                  </button>
                </div>
                {event.action === 'task_status_changed' && event.fromStatus && event.toStatus && (
                  <div className="activity-status">
                    <span>{t(statusKeys[event.fromStatus as keyof typeof statusKeys])}</span>
                    <ArrowRight size={14} />
                    <span>{t(statusKeys[event.toStatus as keyof typeof statusKeys])}</span>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                {onOpenTask && taskStillActive && (
                  <button
                    type="button"
                    onClick={() => onOpenTask(event.taskId)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-outline-variant/50 bg-surface-container hover:border-primary/45 hover:text-primary text-[11px] font-semibold text-on-surface-variant transition-colors"
                  >
                    <span>{t('activityOpenTask')}</span>
                    <ArrowUpRight size={12} />
                  </button>
                )}
                <time
                  dateTime={event.createdAt}
                  title={new Date(event.createdAt).toLocaleString(locale === 'vi' ? 'vi-VN' : 'en-US')}
                >
                  {new Date(event.createdAt).toLocaleString(locale === 'vi' ? 'vi-VN' : 'en-US', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}
                </time>
              </div>
            </li>
          );
        })}
      </ol>
      {nextPage !== null && (
        <button type="button" className="activity-more" disabled={loading} onClick={() => void loadMore()}>
          {loading ? t('loading') : t('activityLoadMore')}
        </button>
      )}
    </section>
  );
}
