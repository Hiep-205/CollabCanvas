import { Bell, CheckCheck, Clock } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { usePreferences } from '../../app/Preferences';
import { getUserColor, getInitials } from '../realtime/colorHash';
import type {
  AssignmentNotifyEvent,
  CommentMutatedEvent,
  MentionNotifyEvent,
} from '../realtime/useWorkspaceSocket';
import { listMentions, markAllMentionsRead, markMentionRead } from '../comments/api';
import type { MentionItem } from '../comments/api';
import { listAssignmentNotifications, markAllAssignmentNotificationsRead, markAssignmentNotificationRead } from './assignmentApi';
import type { AssignmentNotification } from './assignmentApi';
import { listDueReminders, type DueReminderItem } from './dueRemindersApi';

interface NotificationsPopoverProps {
  onOpenTask?: (workspaceId: string, taskId: string) => void;
  lastMentionNotifyEvent?: MentionNotifyEvent | null;
  lastAssignmentNotifyEvent?: AssignmentNotifyEvent | null;
  lastCommentMutatedEvent?: CommentMutatedEvent | null;
}

function formatNotificationTime(dateString: string, locale: string): string {
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '';
  const minutes = Math.max(0, Math.floor((Date.now() - date.getTime()) / 60_000));
  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (minutes < 60) return relative.format(-minutes, 'minute');
  if (minutes < 1_440) return relative.format(-Math.floor(minutes / 60), 'hour');
  if (minutes < 10_080) return relative.format(-Math.floor(minutes / 1_440), 'day');
  return date.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
}

export function NotificationsPopover({
  onOpenTask,
  lastMentionNotifyEvent,
  lastAssignmentNotifyEvent,
  lastCommentMutatedEvent,
}: NotificationsPopoverProps) {
  const { locale, t } = usePreferences();
  const [isOpen, setIsOpen] = useState(false);
  const [filter, setFilter] = useState<'unread' | 'all'>('unread');
  const [mentions, setMentions] = useState<MentionItem[]>([]);
  const [unreadCount, setUnreadCount] = useState<number>(0);
  const [mentionRevision, setMentionRevision] = useState(0);
  const [loading, setLoading] = useState(false);
  const [assignments, setAssignments] = useState<AssignmentNotification[]>([]);
  const [assignmentCount, setAssignmentCount] = useState(0);
  const [assignmentPage, setAssignmentPage] = useState<number | null>(null);
  const [assignmentRevision, setAssignmentRevision] = useState(0);
  const [assignmentError, setAssignmentError] = useState(false);
  const [dueReminders, setDueReminders] = useState<DueReminderItem[]>([]);
  const totalUnread = unreadCount + assignmentCount;

  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    const loadReminders = async () => {
      if (document.hidden) return;
      const res = await listDueReminders();
      if (active) setDueReminders(res.items);
    };
    void loadReminders();
    const timer = window.setInterval(() => {
      if (!isOpen) void loadReminders();
    }, 45_000);
    document.addEventListener('visibilitychange', loadReminders);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', loadReminders);
    };
  }, [isOpen, lastAssignmentNotifyEvent]);

  useEffect(() => {
    let active = true;
    let request = 0;
    const load = async () => {
      if (document.hidden) return;
      const current = ++request;
      try {
        const result = await listAssignmentNotifications(isOpen ? filter : 'unread');
        if (!active || current !== request) return;
        setAssignmentCount(result.unreadCount);
        setAssignmentError(false);
        if (isOpen) {
          setAssignments(result.items);
          setAssignmentPage(result.nextPage);
        }
      } catch { if (active && current === request) setAssignmentError(true); }
    };
    void load();
    const timer = window.setInterval(() => { if (!isOpen) void load(); }, 30_000);
    document.addEventListener('visibilitychange', load);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [isOpen, filter, assignmentRevision, lastAssignmentNotifyEvent]);

  // Sync mention unread count & list on mount, tab focus, polling (for Dashboard), and comment updates/deletes
  useEffect(() => {
    let active = true;
    let request = 0;
    const loadMentions = async () => {
      if (document.hidden) return;
      const current = ++request;
      try {
        const res = await listMentions(isOpen && filter === 'all' ? 'all' : 'unread', 1);
        if (!active || current !== request) return;
        setUnreadCount(typeof res.unreadCount === 'number' ? res.unreadCount : res.items.length);
        if (isOpen) {
          setMentions(res.items);
          setLoading(false);
        }
      } catch {
        if (active && current === request && isOpen) setLoading(false);
      }
    };
    void loadMentions();
    const timer = window.setInterval(() => { if (!isOpen) void loadMentions(); }, 30_000);
    document.addEventListener('visibilitychange', loadMentions);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', loadMentions);
    };
  }, [isOpen, filter, mentionRevision, lastCommentMutatedEvent]);

  // Handle incoming realtime mention notification
  useEffect(() => {
    if (!lastMentionNotifyEvent) return;

    const timer = setTimeout(() => {
      setMentionRevision((value) => value + 1);

      const newItem: MentionItem = {
        commentId: lastMentionNotifyEvent.commentId,
        workspaceId: lastMentionNotifyEvent.workspaceId,
        workspaceName: '',
        taskId: lastMentionNotifyEvent.taskId,
        taskTitle: lastMentionNotifyEvent.taskTitle,
        author: {
          id: '',
          displayName: lastMentionNotifyEvent.authorName,
        },
        content: lastMentionNotifyEvent.contentPreview,
        isRead: false,
        createdAt: new Date().toISOString(),
      };

      setMentions((prev) => [newItem, ...prev.filter((m) => m.commentId !== newItem.commentId)]);
    }, 0);

    return () => clearTimeout(timer);
  }, [lastMentionNotifyEvent]);

  // Handle incoming realtime assignment notification
  useEffect(() => {
    if (!lastAssignmentNotifyEvent) return;
    const timer = setTimeout(() => {
      setAssignmentRevision((value) => value + 1);
    }, 0);
    return () => clearTimeout(timer);
  }, [lastAssignmentNotifyEvent]);

  // Close on outside click or Escape
  useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  const handleMarkAllRead = async () => {
    if (assignmentCount > 0) {
      try {
        await markAllAssignmentNotificationsRead();
        setAssignmentCount(0);
        setAssignments((items) => items.map((item) => ({ ...item, isRead: true })));
        setAssignmentRevision((value) => value + 1);
      } catch { setAssignmentError(true); }
    }
    if (!unreadCount) return;
    try {
      await markAllMentionsRead();
      setUnreadCount(0);
      setMentions((prev) => prev.map((m) => ({ ...m, isRead: true })));
    } catch {
      // Ignore
    }
  };

  const handleAssignmentClick = async (item: AssignmentNotification) => {
    if (!item.isRead) {
      try { await markAssignmentNotificationRead(item.id); }
      catch { /* Navigation still validates access to the task. */ }
      setAssignmentRevision((value) => value + 1);
    }
    setIsOpen(false);
    onOpenTask?.(item.workspaceId, item.taskId);
  };

  const loadMoreAssignments = async () => {
    if (!assignmentPage) return;
    try {
      const result = await listAssignmentNotifications(filter, assignmentPage);
      setAssignments((items) => [...new Map([...items, ...result.items].map((item) => [item.id, item])).values()]);
      setAssignmentPage(result.nextPage);
    } catch { setAssignmentError(true); }
  };

  const visibleMentions = filter === 'unread' ? mentions.filter((item) => !item.isRead) : mentions;
  const visibleAssignments = filter === 'unread' ? assignments.filter((item) => !item.isRead) : assignments;
  const combinedNotifications = [
    ...visibleAssignments.map((item) => ({ kind: 'assignment' as const, createdAt: item.createdAt, item })),
    ...visibleMentions.map((item) => ({ kind: 'mention' as const, createdAt: item.createdAt, item })),
  ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const handleItemClick = async (item: MentionItem) => {
    if (!item.isRead) {
      try {
        await markMentionRead(item.commentId);
        setUnreadCount((prev) => Math.max(0, prev - 1));
        setMentions((prev) =>
          prev.map((m) => (m.commentId === item.commentId ? { ...m, isRead: true } : m)),
        );
      } catch {
        // Continue navigation regardless
      }
    }

    setIsOpen(false);
    if (onOpenTask) {
      onOpenTask(item.workspaceId, item.taskId);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      {/* Bell Trigger Button */}
      <button
        type="button"
        aria-label={t('notifications')}
        aria-expanded={isOpen}
        onClick={() => { if (!isOpen) setLoading(true); setIsOpen(!isOpen); }}
        className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-outline-variant/50 bg-surface-container text-on-surface-variant hover:text-on-surface hover:border-primary/50 transition-all cursor-pointer"
        title={t('notifications')}
      >
        <Bell size={16} />
        {totalUnread > 0 ? (
          <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center px-1 rounded-full bg-rose-500 text-[10px] font-extrabold text-white shadow-md ring-2 ring-surface animate-in zoom-in-50">
            {totalUnread > 9 ? '9+' : totalUnread}
          </span>
        ) : dueReminders.length > 0 ? (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-amber-500 ring-2 ring-surface"
          />
        ) : null}
      </button>

      {/* Popover Dropdown */}
      {isOpen && (
        <div className="cc-floating-panel fixed inset-x-3 top-16 z-50 overflow-hidden rounded-2xl border border-outline-variant/50 bg-surface-container-high/95 shadow-2xl backdrop-blur-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-96">
          {/* Header */}
          <div className="p-3 border-b border-outline-variant/30 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-bold text-sm text-on-surface">{t('notifications')}</span>
              {totalUnread > 0 && (
                <span className="cc-badge-danger px-1.5 py-0.5 rounded-full border text-[10px] font-bold">
                  {totalUnread}
                </span>
              )}
            </div>

            {totalUnread > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                className="text-[11px] text-primary hover:underline font-semibold flex items-center gap-1"
                title={t('markAllRead')}
              >
                <CheckCheck size={13} />
                <span>{t('markAllRead')}</span>
              </button>
            )}
          </div>

          {/* Filter Tabs */}
          <div className="flex border-b border-outline-variant/20 px-3 pt-2 gap-3 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setFilter('unread')}
              className={`pb-2 border-b-2 transition-all ${
                filter === 'unread'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {t('unreadMentions')} {totalUnread > 0 && `(${totalUnread})`}
            </button>
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`pb-2 border-b-2 transition-all ${
                filter === 'all'
                  ? 'border-primary text-primary'
                  : 'border-transparent text-on-surface-variant hover:text-on-surface'
              }`}
            >
              {t('allMentions')}
            </button>
          </div>

          {/* Live Due Reminders Section (Zero duplicate spam, disappears when completed/rescheduled) */}
          {dueReminders.length > 0 && (
            <div className="border-b border-outline-variant/25 bg-surface-container/70 px-3 py-2.5">
              <div className="mb-1.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-on-surface-variant">
                <span className="inline-flex items-center gap-1.5">
                  <Clock size={12} className="text-amber-500" />
                  <span>{t('dueRemindersSection')}</span>
                </span>
                <span className="font-mono text-primary">{dueReminders.length}</span>
              </div>
              <div className="max-h-32 overflow-y-auto flex flex-col gap-1">
                {dueReminders.map((rem) => (
                  <button
                    key={`due-${rem.taskId}`}
                    type="button"
                    onClick={() => {
                      setIsOpen(false);
                      onOpenTask?.(rem.workspaceId, rem.taskId);
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg bg-surface-container-low hover:bg-surface-container-high border border-outline-variant/35 flex items-center justify-between gap-2 text-xs transition-colors"
                  >
                    <div className="min-w-0">
                      <strong className="block truncate font-semibold text-on-surface">{rem.taskTitle}</strong>
                      <span className="block truncate text-[10px] text-on-surface-variant">{rem.workspaceName}</span>
                    </div>
                    <span
                      className={`shrink-0 px-1.5 py-0.5 rounded border text-[10px] font-bold ${
                        rem.urgency === 'overdue' ? 'cc-badge-danger' : 'cc-badge-warn'
                      }`}
                    >
                      {t(rem.urgency === 'overdue' ? 'dueReminderOverdue' : 'dueReminderSoon')}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Unified Chronological Notifications List */}
          <div className="max-h-80 overflow-y-auto divide-y divide-outline-variant/15">
            {assignmentError && <p className="p-3 text-xs text-error" role="alert">{t('loadFailed')} <button type="button" className="underline" onClick={() => setAssignmentRevision((value) => value + 1)}>{t('inviteRetry')}</button></p>}
            {loading && combinedNotifications.length === 0 ? (
              <div className="p-6 text-center text-xs text-on-surface-variant">{t('loading')}</div>
            ) : combinedNotifications.length === 0 ? (!assignmentError && (
              <div className="p-8 text-center text-xs text-on-surface-variant/70 italic flex flex-col items-center gap-2">
                <Bell size={24} className="opacity-30" />
                <span>{t('noNotifications')}</span>
              </div>
            )) : (
              combinedNotifications.map((entry) => {
                if (entry.kind === 'assignment') {
                  const item = entry.item;
                  return (
                    <button key={`assign-${item.id}`} type="button" onClick={() => void handleAssignmentClick(item)} className={`block w-full p-3 text-left text-xs hover:bg-surface-container-high ${!item.isRead ? 'bg-primary/5 font-semibold' : ''}`}>
                      <span>{t('assignedTaskNotification')} </span><strong className="text-primary">{item.taskTitle}</strong>
                      <span className="mt-1 block text-on-surface-variant">{item.workspaceName} · {formatNotificationTime(item.createdAt, locale)}</span>
                    </button>
                  );
                }
                const item = entry.item;
                const color = getUserColor(item.author.id);
                const mentionText =
                  item.content === '[Bình luận đã bị xóa]' ? t('commentDeleted') : item.content;

                return (
                  <button type="button"
                    key={`mention-${item.commentId}`}
                    onClick={() => handleItemClick(item)}
                    className={`w-full text-left p-3 flex items-start gap-2.5 hover:bg-surface-container-high transition-colors cursor-pointer group ${
                      !item.isRead ? 'bg-primary/5' : ''
                    }`}
                  >
                    {/* Avatar */}
                    <span
                      className={`w-7 h-7 rounded-full ${color.bg} text-white font-bold text-[10px] flex items-center justify-center shrink-0 mt-0.5 shadow-sm`}
                    >
                      {getInitials(item.author.displayName)}
                    </span>

                    {/* Content */}
                    <span className="flex-1 min-w-0 flex flex-col gap-1">
                      <span className="text-xs text-on-surface leading-snug">
                        <span className="font-bold text-on-surface">{item.author.displayName}</span>{' '}
                        <span className="text-on-surface-variant">{t('mentionedYouIn')}</span>{' '}
                        <span className="font-semibold text-primary">{item.taskTitle}</span>
                        {item.workspaceName && (
                          <span className="text-[10px] text-on-surface-variant/70 ml-1">
                            ({item.workspaceName})
                          </span>
                        )}
                      </span>

                      <span className="text-xs text-on-surface-variant line-clamp-2 italic bg-surface-container/60 p-1.5 rounded-lg border border-outline-variant/10">
                        &ldquo;{mentionText}&rdquo;
                      </span>

                      <span className="text-[10px] text-on-surface-variant/60">{formatNotificationTime(item.createdAt, locale)}</span>
                    </span>

                    {/* Unread indicator */}
                    {!item.isRead && (
                      <span className="w-2 h-2 rounded-full bg-primary shrink-0 mt-1.5" />
                    )}
                  </button>
                );
              })
            )}
            {assignmentPage && <button type="button" className="w-full p-2 text-xs text-primary underline" onClick={() => void loadMoreAssignments()}>{t('olderAssignmentNotifications')}</button>}
          </div>
        </div>
      )}
    </div>
  );
}
