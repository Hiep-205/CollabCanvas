import { api } from '../../app/api';

export type ActivityAction =
  | 'task_created'
  | 'task_updated'
  | 'task_status_changed'
  | 'task_assignees_changed'
  | 'checklist_changed'
  | 'task_trashed'
  | 'task_restored'
  | 'task_labels_changed'
  | 'comment_created'
  | 'attachment_uploaded';

export type ActivityEvent = {
  id: string;
  taskId: string;
  taskTitle: string;
  actorUserId: string;
  actorName: string;
  action: ActivityAction;
  fromStatus: string | null;
  toStatus: string | null;
  createdAt: string;
};

export function listActivity(
  workspaceId: string,
  page: number,
  filters: { taskId?: string; actorId?: string; action?: string } = {},
) {
  const params = new URLSearchParams({ page: String(page) });
  if (filters.taskId) params.set('taskId', filters.taskId);
  if (filters.actorId) params.set('actorId', filters.actorId);
  if (filters.action) params.set('action', filters.action);
  return api<{ items: ActivityEvent[]; nextPage: number | null }>(`/workspaces/${workspaceId}/activity?${params}`);
}
