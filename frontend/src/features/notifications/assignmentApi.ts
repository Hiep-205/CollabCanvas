import { api } from '../../app/api';

export type AssignmentNotification = {
  id: string;
  workspaceId: string;
  workspaceName: string;
  taskId: string;
  taskTitle: string;
  createdAt: string;
  isRead: boolean;
};

const ASSIGNMENT_NOTIFICATIONS_PATH = '/me/assignment-notifications';

export function listAssignmentNotifications(status: 'all' | 'unread', page = 1) {
  return api<{ items: AssignmentNotification[]; unreadCount: number; nextPage: number | null }>(`${ASSIGNMENT_NOTIFICATIONS_PATH}?status=${status}&page=${page}`);
}

export function markAssignmentNotificationRead(id: string) {
  return api(`${ASSIGNMENT_NOTIFICATIONS_PATH}/${id}/read`, { method: 'PATCH' });
}

export function markAllAssignmentNotificationsRead() {
  return api(`${ASSIGNMENT_NOTIFICATIONS_PATH}/read-all`, { method: 'PATCH' });
}
